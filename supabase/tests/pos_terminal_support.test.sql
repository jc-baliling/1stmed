do $$
declare
  v_branch uuid := gen_random_uuid();
  v_foreign uuid := gen_random_uuid();
  v_cashier uuid := gen_random_uuid();
  v_product uuid := gen_random_uuid();
  v_register uuid;
  v_batch uuid;
  v_sale uuid;
  v_hold uuid;
  v_payload jsonb;
  v_snapshot jsonb;
  v_receipt jsonb;
  v_checks int := 0;
begin
  insert into auth.users(id,email) values (v_cashier,v_cashier || '@example.invalid');
  insert into public.branches(id,code,name) values
    (v_branch,'TA-' || left(v_branch::text,8),'Terminal fixture'),
    (v_foreign,'TB-' || left(v_foreign::text,8),'Foreign fixture');
  insert into public.profiles(id,branch_id,full_name) values (v_cashier,v_branch,'Receipt cashier');
  insert into public.registers(branch_id,name) values (v_branch,'Terminal fixture') returning id into v_register;
  insert into public.products(id,sku,brand_name,generic_name,selling_price,vat_type,rx_class,updated_at)
    values (v_product,v_product::text,'Terminal fixture','Fixture',20,'exempt','otc',now() - interval '1 day');
  insert into public.product_barcodes(product_id,barcode) values (v_product,v_product::text);
  insert into public.product_units(product_id,unit_name,conversion_factor) values (v_product,'Box',10);
  insert into public.batches(branch_id,product_id,batch_no,expiry_date,cost_price)
    values (v_branch,v_product,'FRESH',current_date+180,5) returning id into v_batch;
  insert into public.stock_movements(branch_id,product_id,batch_id,type,quantity)
    values (v_branch,v_product,v_batch,'purchase',10);

  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_cashier,'role','authenticated','app_role','cashier','branch_id',v_branch
  )::text,true);
  set local role authenticated;
  perform public.open_shift(v_register,0);
  v_snapshot := public.catalog_snapshot(now() - interval '1 minute');
  assert exists (select 1 from jsonb_array_elements(v_snapshot -> 'products') item
    where item ->> 'id' = v_product::text and item -> 'barcodes' @> jsonb_build_array(v_product::text)
      and (item ->> 'on_hand')::int = 10 and (item #>> '{units,0,conversion_factor}')::int = 10),
    'catalog delta is missing the changed barcode, unit, or branch stock';
  v_checks := v_checks + 1;
  assert (select on_hand from public.stock_on_hand() where product_id = v_product) = 10,
    'stock snapshot does not include branch quantity';
  v_checks := v_checks + 1;

  v_payload := jsonb_build_object('items',jsonb_build_array(jsonb_build_object('product_id',v_product,'qty',1)),
    'payments','[{"method":"cash","amount":20,"tendered":50}]'::jsonb,
    'approver','{"pin":"1234"}'::jsonb);
  v_hold := public.hold_cart(v_register,'Fixture',v_payload);
  assert (select payload ? 'approver' or payload ? 'payments' from public.held_carts where id = v_hold) = false,
    'held cart retained PIN or payment data';
  v_checks := v_checks + 1;
  v_snapshot := public.resume_cart(v_hold);
  assert v_snapshot -> 'items' = v_payload -> 'items'
    and not exists (select 1 from public.held_carts where id = v_hold),
    'held cart was not returned and consumed';
  v_checks := v_checks + 1;
  v_sale := (public.checkout_sale(v_payload,gen_random_uuid(),v_register) ->> 'sale_id')::uuid;
  v_receipt := public.get_receipt(v_sale);
  assert v_receipt ->> 'receipt_no' = 'R-000001' and v_receipt #>> '{branch,name}' = 'Terminal fixture'
    and (v_receipt ->> 'change_due')::numeric = 30 and (v_receipt #>> '{lines,0,line_total}')::numeric = 20,
    'receipt is missing its branch, lines, or change';
  v_checks := v_checks + 1;

  reset role;
  delete from public.product_units where product_id = v_product;
  delete from public.product_barcodes where product_id = v_product;
  set local role authenticated;
  v_snapshot := public.catalog_snapshot(now() - interval '1 minute');
  assert exists (select 1 from jsonb_array_elements(v_snapshot -> 'products') item
    where item ->> 'id' = v_product::text and item -> 'units' = '[]'::jsonb and item -> 'barcodes' = '[]'::jsonb),
    'deleting child rows must emit a catalog delta';
  v_checks := v_checks + 1;

  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_cashier,'role','authenticated','app_role','cashier','branch_id',v_foreign
  )::text,true);
  assert (select on_hand from public.stock_on_hand() where product_id = v_product) = 0,
    'stock polling exposed another branch';
  v_checks := v_checks + 1;
  begin
    perform public.get_receipt(v_sale);
    raise exception 'foreign branch receipt was disclosed';
  exception when insufficient_privilege then null;
  end;
  v_checks := v_checks + 1;
  assert exists (select 1 from pg_class where oid = 'public.pos_catalog_changes'::regclass and relrowsecurity)
    and not has_table_privilege('public.pos_catalog_changes', 'SELECT, INSERT, UPDATE, DELETE'),
    'terminal catalog change tracking must stay private';
  v_checks := v_checks + 1;
  reset role;
  raise exception 'PASS: % checks',v_checks;
end $$;
