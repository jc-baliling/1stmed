do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'batches', 'stock_levels', 'stock_movements', 'stock_counts', 'stock_count_items'
  ] loop
    execute format('grant select on public.%I to authenticated', table_name);
    execute format('create policy inventory_branch_select on public.%I
      for select to authenticated
      using (branch_id = (select public.jwt_branch()) or (select public.jwt_role()) = ''owner'')',
      table_name);
  end loop;
end;
$$;

grant select on public.stock_transfers, public.stock_transfer_items to authenticated;

create policy stock_transfers_branch_select on public.stock_transfers
for select to authenticated
using (
  (select public.jwt_branch()) in (from_branch_id, to_branch_id)
  or (select public.jwt_role()) = 'owner'
);

create policy stock_transfer_items_branch_select on public.stock_transfer_items
for select to authenticated
using (exists (
  select 1 from public.stock_transfers transfer
  where transfer.id = stock_transfer_items.transfer_id
));
