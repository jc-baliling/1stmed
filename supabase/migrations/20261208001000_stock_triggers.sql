create function public.apply_stock_movement()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.stock_levels
  set quantity = quantity + new.quantity, updated_at = now()
  where branch_id = new.branch_id and batch_id = new.batch_id;

  if not found then
    begin
      insert into public.stock_levels (branch_id, product_id, batch_id, quantity)
      values (new.branch_id, new.product_id, new.batch_id, new.quantity);
    exception when unique_violation then
      update public.stock_levels
      set quantity = quantity + new.quantity, updated_at = now()
      where branch_id = new.branch_id and batch_id = new.batch_id;
    end;
  end if;
  return new;
exception when check_violation then
  raise exception 'insufficient_stock' using errcode = 'P0001';
end;
$$;

create trigger trg_apply_stock_movement
after insert on public.stock_movements
for each row execute function public.apply_stock_movement();

create function public.block_ledger_changes()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'ledger_is_append_only';
end;
$$;

create trigger trg_stock_movements_immutable
before update or delete on public.stock_movements
for each row execute function public.block_ledger_changes();

create trigger trg_stock_movements_block_truncate
before truncate on public.stock_movements
for each statement execute function public.block_ledger_changes();

revoke all on function public.apply_stock_movement(), public.block_ledger_changes()
from public, anon, authenticated;

create trigger batches_audit
after insert or update or delete on public.batches
for each row execute function public.write_audit_log();

create trigger stock_counts_audit
after insert or update or delete on public.stock_counts
for each row execute function public.write_audit_log();

create trigger stock_transfers_audit
after insert or update or delete on public.stock_transfers
for each row execute function public.write_audit_log();
