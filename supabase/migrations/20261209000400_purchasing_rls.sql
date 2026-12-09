begin;

grant select on public.suppliers, public.purchase_orders, public.purchase_order_items,
  public.goods_receipts, public.goods_receipt_items, public.supplier_invoices,
  public.supplier_payments to authenticated;
grant insert (name, contact_name, phone, email, address, terms, license_no, is_active)
  on public.suppliers to authenticated;
grant update (name, contact_name, phone, email, address, terms, license_no, is_active, deleted_at)
  on public.suppliers to authenticated;

drop policy if exists suppliers_read on public.suppliers;
create policy suppliers_read on public.suppliers for select to authenticated
  using ((select auth.uid()) is not null);
drop policy if exists suppliers_insert on public.suppliers;
create policy suppliers_insert on public.suppliers for insert to authenticated
  with check ((select public.jwt_role()) in ('inventory_clerk', 'manager', 'owner'));
drop policy if exists suppliers_update on public.suppliers;
create policy suppliers_update on public.suppliers for update to authenticated
  using ((select public.jwt_role()) in ('inventory_clerk', 'manager', 'owner'))
  with check ((select public.jwt_role()) in ('inventory_clerk', 'manager', 'owner'));

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'purchase_orders', 'goods_receipts', 'goods_receipt_items', 'supplier_invoices'
  ] loop
    execute format('drop policy if exists purchasing_branch_read on public.%I', v_table);
    execute format('create policy purchasing_branch_read on public.%I for select to authenticated
      using ((select public.jwt_role()) = ''owner'' or (
        (select public.jwt_role()) in (''inventory_clerk'', ''manager'')
        and branch_id = (select public.jwt_branch())
      ))', v_table);
  end loop;
end $$;

drop policy if exists purchase_order_items_read on public.purchase_order_items;
create policy purchase_order_items_read on public.purchase_order_items for select to authenticated
  using (exists (
    select 1 from public.purchase_orders where id = purchase_order_items.po_id
  ));

drop policy if exists supplier_payments_read on public.supplier_payments;
create policy supplier_payments_read on public.supplier_payments for select to authenticated
  using ((select public.jwt_role()) in ('manager', 'owner') and exists (
    select 1 from public.supplier_invoices where id = supplier_payments.invoice_id
  ));

commit;
