do $$
declare
  v_user uuid := gen_random_uuid();
  v_branch uuid := gen_random_uuid();
  v_other_branch uuid := gen_random_uuid();
  v_supplier uuid;
  v_order uuid;
  v_other_order uuid;
  v_checks int := 0;
begin
  insert into auth.users(id, email) values (v_user, v_user || '@example.invalid');
  insert into public.branches(id, name, code) values
    (v_branch, 'Purchasing RLS', 'PA-' || left(v_branch::text, 8)),
    (v_other_branch, 'Purchasing RLS foreign', 'PB-' || left(v_other_branch::text, 8));
  insert into public.suppliers(name) values ('Purchasing RLS fixture') returning id into v_supplier;
  insert into public.purchase_orders(branch_id, po_no, supplier_id, created_by) values
    (v_branch, 'PO-TEST', v_supplier, v_user) returning id into v_order;
  insert into public.purchase_orders(branch_id, po_no, supplier_id, created_by) values
    (v_other_branch, 'PO-TEST', v_supplier, v_user) returning id into v_other_order;

  perform set_config('request.jwt.claims', jsonb_build_object(
    'role', 'authenticated', 'sub', v_user, 'app_role', 'cashier', 'branch_id', v_branch
  )::text, true);
  set local role authenticated;
  assert exists (select 1 from public.suppliers where id = v_supplier), 'supplier directory is unreadable';
  v_checks := v_checks + 1;
  update public.suppliers set name = 'Unauthorized' where id = v_supplier;
  assert not found, 'cashier modified a supplier';
  v_checks := v_checks + 1;
  assert not exists (select 1 from public.purchase_orders where id = v_order), 'cashier read a purchase order';
  v_checks := v_checks + 1;

  perform set_config('request.jwt.claims', jsonb_build_object(
    'role', 'authenticated', 'sub', v_user, 'app_role', 'inventory_clerk', 'branch_id', v_branch
  )::text, true);
  update public.suppliers set name = 'Authorized' where id = v_supplier;
  assert found, 'inventory clerk could not update a supplier';
  v_checks := v_checks + 1;
  assert exists (select 1 from public.purchase_orders where id = v_order)
    and not exists (select 1 from public.purchase_orders where id = v_other_order),
    'inventory clerk purchase order visibility is not branch-scoped';
  v_checks := v_checks + 1;

  perform set_config('request.jwt.claims', jsonb_build_object(
    'role', 'authenticated', 'sub', v_user, 'app_role', 'owner'
  )::text, true);
  assert (select count(*) from public.purchase_orders where id in (v_order, v_other_order)) = 2,
    'owner cannot view both branches';
  v_checks := v_checks + 1;
  assert not has_table_privilege('public.purchase_orders', 'INSERT, UPDATE, DELETE')
    and not has_table_privilege('public.purchase_order_items', 'INSERT, UPDATE, DELETE')
    and not has_table_privilege('public.goods_receipts', 'INSERT, UPDATE, DELETE')
    and not has_table_privilege('public.goods_receipt_items', 'INSERT, UPDATE, DELETE')
    and not has_table_privilege('public.supplier_invoices', 'INSERT, UPDATE, DELETE'),
    'the authenticated role has direct document write access';
  v_checks := v_checks + 1;

  reset role;
  raise exception 'PASS: % checks', v_checks;
end $$;
