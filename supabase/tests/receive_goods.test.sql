do $$
declare
  v_branch uuid := gen_random_uuid();
  v_user uuid := gen_random_uuid();
  v_product uuid := gen_random_uuid();
  v_supplier uuid;
  v_order uuid;
  v_receipt uuid;
  v_payload jsonb;
  v_items jsonb;
  v_checks integer := 0;
begin
  insert into auth.users(id, email) values (v_user, v_user || '@example.invalid');
  insert into public.branches(id, name, code) values (v_branch, 'Receiving test', 'RC-' || left(v_branch::text, 8));
  insert into public.products(id, sku, brand_name, generic_name, rx_class, vat_type, selling_price)
    values (v_product, v_product::text, 'Receiving test', 'Receiving test', 'otc', 'vatable', 10);
  insert into public.suppliers(name) values ('Test supplier') returning id into v_supplier;
  insert into public.settings(branch_id, key, value) values (v_branch, 'min_shelf_life_days', '90');

  perform set_config('request.jwt.claims', jsonb_build_object(
    'role', 'authenticated', 'sub', v_user, 'app_role', 'inventory_clerk', 'branch_id', v_branch
  )::text, true);
  set local role authenticated;
  v_order := public.save_purchase_order(null, jsonb_build_object(
    'supplier_id', v_supplier, 'items', jsonb_build_array(jsonb_build_object(
      'product_id', v_product, 'ordered_qty', 20, 'unit_cost', 3
    ))
  ));
  assert exists (select 1 from public.purchase_orders where id = v_order and subtotal = 60 and po_no = 'PO-000001'),
    'purchase order number or subtotal is incorrect';
  v_checks := v_checks + 1;
  perform public.send_purchase_order(v_order);
  v_items := jsonb_build_array(jsonb_build_object(
    'product_id', v_product, 'batch_no', 'FIRST', 'qty', 10, 'unit_cost', 2, 'expiry_date', current_date + 120
  ));
  v_payload := jsonb_build_object('supplier_id', v_supplier, 'purchase_order_id', v_order, 'items', v_items);
  v_receipt := public.receive_goods(v_payload);
  assert exists (select 1 from public.goods_receipts where id = v_receipt and total_cost = 20)
    and exists (select 1 from public.goods_receipt_items where receipt_id = v_receipt and qty = 10),
    'receipt or receipt line is missing';
  v_checks := v_checks + 1;
  assert (select status from public.purchase_orders where id = v_order) = 'partial'
    and (select received_qty from public.purchase_order_items where po_id = v_order) = 10,
    'partial receiving status or quantity is incorrect';
  v_checks := v_checks + 1;

  begin
    perform public.receive_goods(jsonb_set(v_payload, '{items,0,expiry_date}', to_jsonb(current_date + 121)));
    raise exception 'mismatched expiry accepted';
  exception when raise_exception then
    assert sqlerrm = 'batch_expiry_mismatch', 'expected batch_expiry_mismatch';
  end;
  v_checks := v_checks + 1;

  v_payload := jsonb_set(jsonb_set(jsonb_set(v_payload, '{items,0,batch_no}', '"SECOND"'),
    '{items,0,expiry_date}', to_jsonb(current_date + 10)), '{items,0,unit_cost}', '4');
  begin
    perform public.receive_goods(v_payload);
    raise exception 'short shelf life accepted without approval';
  exception when raise_exception then
    assert sqlerrm = 'minimum_shelf_life', 'expected minimum_shelf_life';
  end;
  v_checks := v_checks + 1;

  perform set_config('request.jwt.claims', jsonb_build_object(
    'role', 'authenticated', 'sub', v_user, 'app_role', 'manager', 'branch_id', v_branch
  )::text, true);
  v_receipt := public.receive_goods(v_payload || jsonb_build_object(
    'override_shelf_life', true, 'override_reason', 'Approved allocation', 'supplier_invoice_no', 'INV-TEST'
  ));
  assert (select status from public.purchase_orders where id = v_order) = 'received'
    and (select received_qty from public.purchase_order_items where po_id = v_order) = 20,
    'completed receiving status or quantity is incorrect';
  v_checks := v_checks + 1;
  assert exists (select 1 from public.goods_receipts where id = v_receipt and notes like '%Approved allocation%')
    and exists (select 1 from public.supplier_invoices where goods_receipt_id = v_receipt and amount = 40),
    'override reason or supplier invoice is missing';
  v_checks := v_checks + 1;
  assert (select cost_price from public.products where id = v_product) = 3, 'weighted-average cost is incorrect';
  v_checks := v_checks + 1;
  assert (select sum(quantity) from public.stock_levels where product_id = v_product) = 20
    and (select count(*) from public.stock_movements where product_id = v_product and type = 'purchase') = 2,
    'stock levels or purchase ledger entries are incorrect';
  v_checks := v_checks + 1;
  assert not exists (select 1 from public.check_stock_integrity() issue
    join public.batches batch on batch.id = issue.batch_id where batch.product_id = v_product),
    'receiving produced a ledger discrepancy';
  v_checks := v_checks + 1;
  perform set_config('request.jwt.claims', jsonb_build_object(
    'role', 'authenticated', 'sub', v_user, 'app_role', 'cashier', 'branch_id', v_branch
  )::text, true);
  begin
    perform public.receive_goods(v_payload);
    raise exception 'cashier could receive stock';
  exception when insufficient_privilege then null;
  end;
  v_checks := v_checks + 1;
  reset role;
  raise exception 'PASS: % checks', v_checks;
end $$;
