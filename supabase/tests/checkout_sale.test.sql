do $$
declare
  v_branch uuid := gen_random_uuid();
  v_foreign uuid := gen_random_uuid();
  v_user uuid := gen_random_uuid();
  v_other uuid := gen_random_uuid();
  v_product uuid := gen_random_uuid();
  v_rx uuid := gen_random_uuid();
  v_key uuid := gen_random_uuid();
  v_register uuid;
  v_other_register uuid;
  v_shift uuid;
  v_first uuid;
  v_second uuid;
  v_expired uuid;
  v_unit uuid;
  v_sale uuid;
  v_payload jsonb;
  v_result jsonb;
  v_attempt record;
  v_checks int := 0;
begin
  insert into auth.users (id,email) values (v_user,v_user || '@example.invalid'), (v_other,v_other || '@example.invalid');
  insert into public.branches (id,code,name) values (v_branch,'CX-' || left(v_branch::text,8),'Checkout fixture');
  insert into public.branches (id,code,name) values (v_foreign,'CY-' || left(v_foreign::text,8),'Foreign checkout fixture');
  insert into public.profiles (id,branch_id,full_name) values (v_user,v_branch,'Checkout cashier'), (v_other,v_branch,'Other cashier');
  insert into public.registers (branch_id,name) values (v_branch,'First') returning id into v_register;
  insert into public.registers (branch_id,name) values (v_branch,'Second') returning id into v_other_register;
  insert into public.products (id,sku,brand_name,generic_name,selling_price,vat_type,rx_class) values
    (v_product,v_product::text,'Checkout box','Fixture',10,'vatable','otc'),
    (v_rx,v_rx::text,'Checkout Rx','Fixture',10,'vatable','rx');
  insert into public.product_units (product_id,unit_name,conversion_factor,price)
    values (v_product,'Box',10,95) returning id into v_unit;
  insert into public.batches (branch_id,product_id,batch_no,expiry_date,cost_price)
    values (v_branch,v_product,'FIRST',current_date+30,5) returning id into v_first;
  insert into public.batches (branch_id,product_id,batch_no,expiry_date,cost_price)
    values (v_branch,v_product,'SECOND',current_date+60,6) returning id into v_second;
  insert into public.batches (branch_id,product_id,batch_no,expiry_date,cost_price)
    values (v_branch,v_product,'OLD',current_date-3,4) returning id into v_expired;
  insert into public.stock_movements (branch_id,product_id,batch_id,type,quantity)
    values (v_branch,v_product,v_first,'purchase',4),(v_branch,v_product,v_second,'purchase',8),
           (v_branch,v_product,v_expired,'purchase',20);
  insert into public.shifts (branch_id,register_id,cashier_id,opening_cash)
    values (v_branch,v_other_register,v_other,0);
  v_payload := jsonb_build_object(
    'items',jsonb_build_array(jsonb_build_object('product_id',v_product,'unit_id',v_unit,'qty',1)),
    'payments','[{"method":"cash","amount":45,"tendered":50},{"method":"gcash","amount":50,"reference_no":"TEST"}]'::jsonb
  );
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub',v_user,'role','authenticated','app_role','cashier','branch_id',v_branch
  )::text,true);
  set local role authenticated;
  for v_attempt in
    select * from (values (v_register), (v_other_register)) as registers(id)
  loop
    begin
      perform public.checkout_sale(v_payload,v_key,v_attempt.id);
      raise exception 'checkout accepted without an owned shift';
    exception when raise_exception then
      assert sqlerrm = 'shift_required', 'expected shift_required';
    end;
    v_checks := v_checks + 1;
  end loop;
  v_shift := public.open_shift(v_register,0);
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub',v_user,'role','authenticated','app_role','cashier','branch_id',v_foreign
  )::text,true);
  begin
    perform public.checkout_sale(v_payload,v_key,v_register,v_branch);
    raise exception 'checkout used a foreign register';
  exception when raise_exception then
    assert sqlerrm = 'shift_required', 'non-owner must use the JWT branch';
  end;
  v_checks := v_checks + 1;
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub',v_user,'role','authenticated','app_role','cashier','branch_id',v_branch
  )::text,true);

  for v_attempt in
    select * from (values
      (jsonb_set(v_payload,'{payments,1,amount}','49'), 'payment_mismatch'),
      (v_payload #- '{payments,1,reference_no}', 'reference_required'),
      (jsonb_set(v_payload,'{items,0,batch_id}',to_jsonb(v_expired)), 'batch_expired'),
      (jsonb_set(v_payload,'{items,0,batch_id}',to_jsonb(v_first)), 'insufficient_stock'),
      (jsonb_set(v_payload,'{items}',jsonb_build_array(jsonb_build_object('product_id',v_rx,'qty',1))), 'rx_not_enabled')
    ) as attempts(payload, message)
  loop
    begin
      perform public.checkout_sale(v_attempt.payload,v_key,v_register);
      raise exception 'invalid checkout succeeded';
    exception when raise_exception then
      assert sqlerrm = v_attempt.message, format('expected %s, got %s',v_attempt.message,sqlerrm);
    end;
    v_checks := v_checks + 1;
  end loop;

  v_result := public.checkout_sale(v_payload,v_key,v_register);
  v_sale := (v_result ->> 'sale_id')::uuid;
  assert (v_result ->> 'receipt_no') = 'R-000001' and (v_result ->> 'change_due')::numeric = 5,
    'wrong receipt number or split cash change';
  v_checks := v_checks + 1;
  assert (select count(*) from public.payments where sale_id = v_sale) = 2,
    'split payment rows missing';
  v_checks := v_checks + 1;
  assert (select count(*) from public.sale_items where sale_id = v_sale) = 2
    and (select base_qty from public.sale_items where sale_id = v_sale and batch_id = v_first) = 4
    and (select base_qty from public.sale_items where sale_id = v_sale and batch_id = v_second) = 6,
    'wrong FEFO allocation or box conversion';
  v_checks := v_checks + 1;
  assert (select sum(line_total) from public.sale_items where sale_id = v_sale) = 95
    and (select sum(vat_amount) from public.sale_items where sale_id = v_sale) = 10.18,
    'split line allocations do not reconcile';
  v_checks := v_checks + 1;
  assert (select count(*) from public.stock_movements where reference_id = v_sale and type = 'sale') = 2
    and (select quantity from public.stock_levels where batch_id = v_expired) = 20,
    'wrong stock movements or expired stock changed';
  v_checks := v_checks + 1;
  v_result := public.checkout_sale(v_payload,v_key,v_register);
  assert (v_result ->> 'replayed')::boolean and (v_result ->> 'sale_id')::uuid = v_sale
    and (select count(*) from public.stock_movements where reference_id = v_sale) = 2,
    'retry created a different sale or more stock movements';
  v_checks := v_checks + 1;

  v_payload := jsonb_build_object(
    'items',jsonb_build_array(jsonb_build_object('product_id',v_product,'batch_id',v_second,'qty',2)),
    'payments','[{"method":"cash","amount":20,"tendered":20}]'::jsonb
  );
  begin
    v_result := public.checkout_sale(v_payload,gen_random_uuid(),v_register);
    assert (v_result ->> 'receipt_no') = 'R-000002', 'rollback fixture did not allocate the next receipt';
    raise exception 'rollback_checkout_fixture';
  exception when raise_exception then
    assert sqlerrm = 'rollback_checkout_fixture', 'unexpected error in rollback fixture';
  end;
  v_checks := v_checks + 1;
  v_result := public.checkout_sale(v_payload,gen_random_uuid(),v_register);
  assert (v_result ->> 'receipt_no') = 'R-000002' and (v_result ->> 'change_due')::numeric = 0,
    'exact cash payment or next receipt number is incorrect';
  v_checks := v_checks + 1;
  begin
    perform public.checkout_sale(v_payload #- '{items,0,batch_id}',gen_random_uuid(),v_register);
    raise exception 'checkout used only-expired stock';
  exception when raise_exception then
    assert sqlerrm = 'insufficient_stock', 'only-expired stock must be unavailable';
  end;
  v_checks := v_checks + 1;
  assert not exists (select 1 from public.check_stock_integrity() issue
    where issue.batch_id in (v_first,v_second,v_expired)), 'checkout corrupted stock integrity';
  v_checks := v_checks + 1;
  reset role;
  raise exception 'PASS: % checks',v_checks;
end $$;
