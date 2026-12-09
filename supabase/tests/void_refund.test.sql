do $$
declare
  v_branch uuid := gen_random_uuid();
  v_cashier uuid := gen_random_uuid();
  v_manager uuid := gen_random_uuid();
  v_product uuid := gen_random_uuid();
  v_register uuid;
  v_shift uuid;
  v_new_shift uuid;
  v_batch uuid;
  v_sale uuid;
  v_item uuid;
  v_result jsonb;
  v_payload jsonb;
  v_checks int := 0;
begin
  insert into auth.users(id,email) values
    (v_cashier,v_cashier || '@example.invalid'), (v_manager,v_manager || '@example.invalid');
  insert into public.branches(id,code,name) values
    (v_branch,'VF-' || left(v_branch::text,8),'Void/refund fixture');
  insert into public.profiles(id,branch_id,full_name,pin_hash) values
    (v_cashier,v_branch,'Cashier fixture',null),
    (v_manager,v_branch,'Manager fixture',extensions.crypt('3141',extensions.gen_salt('bf')));
  insert into public.user_roles(user_id,role,branch_id) values
    (v_cashier,'cashier',v_branch), (v_manager,'manager',v_branch);
  insert into public.settings(branch_id,key,value) values
    (v_branch,'refund_window_days','7'), (v_branch,'void_requires_open_shift','true');
  insert into public.registers(branch_id,name) values (v_branch,'Reversal register') returning id into v_register;
  insert into public.products(id,sku,brand_name,generic_name,selling_price,vat_type,rx_class)
    values (v_product,v_product::text,'Reversal fixture','Fixture',10.01,'exempt','otc');
  insert into public.batches(branch_id,product_id,batch_no,expiry_date,cost_price)
    values (v_branch,v_product,'FIXTURE',current_date + 180,5) returning id into v_batch;
  insert into public.stock_movements(branch_id,product_id,batch_id,type,quantity)
    values (v_branch,v_product,v_batch,'purchase',20);

  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_cashier,'role','authenticated','app_role','cashier','branch_id',v_branch
  )::text,true);
  set local role authenticated;
  v_shift := public.open_shift(v_register,0);
  v_payload := jsonb_build_object(
    'items',jsonb_build_array(jsonb_build_object('product_id',v_product,'qty',3,
      'manual_discount','{"type":"amount","value":1}'::jsonb)),
    'payments','[{"method":"cash","amount":29.03,"tendered":30}]'::jsonb
  );
  v_result := public.checkout_sale(v_payload,gen_random_uuid(),v_register);
  v_sale := (v_result ->> 'sale_id')::uuid;
  begin
    perform public.void_sale(v_sale,'No approving manager');
    raise exception 'unauthorized void succeeded';
  exception when raise_exception then
    assert sqlerrm = 'approval_required', 'wrong missing approval error';
  end;
  v_checks := v_checks + 1;
  v_result := public.void_sale(v_sale,'Fixture void',v_manager,'3141');
  assert v_result ->> 'status' = 'voided'
    and (select quantity from public.stock_levels where batch_id = v_batch) = 20,
    'void did not restore stock to the original batch';
  v_checks := v_checks + 1;
  begin
    perform public.void_sale(v_sale,'Duplicate',v_manager,'3141');
    raise exception 'duplicate void succeeded';
  exception when raise_exception then
    assert sqlerrm = 'already_voided', 'wrong duplicate void error';
  end;
  v_checks := v_checks + 1;

  v_result := public.checkout_sale(v_payload,gen_random_uuid(),v_register);
  v_sale := (v_result ->> 'sale_id')::uuid;
  select id into v_item from public.sale_items where sale_id = v_sale;
  begin
    perform public.refund_sale(v_sale,jsonb_build_array(jsonb_build_object('sale_item_id',v_item,'qty',1)),
      'No approving manager','cash');
    raise exception 'unauthorized refund succeeded';
  exception when raise_exception then
    assert sqlerrm = 'approval_required', 'wrong refund approval error';
  end;
  v_checks := v_checks + 1;
  begin
    perform public.refund_sale(v_sale,jsonb_build_array(jsonb_build_object('sale_item_id',v_item,'qty',4)),
      'Above original quantity','cash',v_manager,'3141');
    raise exception 'excess refund succeeded';
  exception when raise_exception then
    assert sqlerrm = 'refund_exceeds_sold', 'wrong excess refund error';
  end;
  v_checks := v_checks + 1;
  v_result := public.refund_sale(v_sale,jsonb_build_array(jsonb_build_object('sale_item_id',v_item,'qty',1)),
    'Partial return','cash',v_manager,'3141');
  assert (v_result ->> 'amount')::numeric = 9.68 and v_result ->> 'status' = 'partially_refunded',
    'wrong partial refund amount or status';
  v_checks := v_checks + 1;
  assert exists (select 1 from public.refunds where id = (v_result ->> 'refund_id')::uuid and shift_id = v_shift),
    'refund is missing from the caller shift';
  v_checks := v_checks + 1;

  reset role;
  update public.products set is_cold_chain = true where id = v_product;
  set local role authenticated;
  v_result := public.refund_sale(v_sale,jsonb_build_array(jsonb_build_object('sale_item_id',v_item,'qty',2)),
    'Remaining return','cash',v_manager,'3141');
  assert (v_result ->> 'amount')::numeric = 19.35 and v_result ->> 'status' = 'refunded',
    'final refund did not take the exact remaining amount';
  v_checks := v_checks + 1;
  assert exists (select 1 from public.refund_items where refund_id = (v_result ->> 'refund_id')::uuid and not restocked)
    and (select quantity from public.stock_levels where batch_id = v_batch) = 18,
    'cold-chain stock was incorrectly restocked';
  v_checks := v_checks + 1;

  v_result := public.checkout_sale(v_payload,gen_random_uuid(),v_register);
  v_sale := (v_result ->> 'sale_id')::uuid;
  select id into v_item from public.sale_items where sale_id = v_sale;
  reset role;
  update public.sales set completed_at = now() - interval '8 days' where id = v_sale;
  set local role authenticated;
  begin
    perform public.refund_sale(v_sale,jsonb_build_array(jsonb_build_object('sale_item_id',v_item,'qty',1)),
      'Past deadline','cash',v_manager,'3141');
    raise exception 'late refund succeeded';
  exception when raise_exception then
    assert sqlerrm = 'refund_window_expired', 'wrong refund window error';
  end;
  v_checks := v_checks + 1;
  perform public.close_shift(v_shift,29.03,'{}',null);
  begin
    perform public.void_sale(v_sale,'Closed shift',v_manager,'3141');
    raise exception 'void succeeded after shift close';
  exception when raise_exception then
    assert sqlerrm = 'shift_closed', 'wrong closed shift error';
  end;
  v_checks := v_checks + 1;

  v_new_shift := public.open_shift(v_register,0);
  reset role;
  update public.sales set completed_at = now() where id = v_sale;
  update public.products set is_cold_chain = false, rx_class = 'rx' where id = v_product;
  set local role authenticated;
  v_result := public.refund_sale(v_sale,jsonb_build_array(jsonb_build_object('sale_item_id',v_item,'qty',1)),
    'Class changed since sale','cash',v_manager,'3141');
  assert exists (select 1 from public.refund_items where refund_id = (v_result ->> 'refund_id')::uuid and not restocked)
    and exists (select 1 from public.refunds where id = (v_result ->> 'refund_id')::uuid and shift_id = v_new_shift),
    'non-OTC stock was restocked or refund used the original shift';
  v_checks := v_checks + 1;

  reset role;
  update public.products set rx_class = 'otc' where id = v_product;
  update public.batches set expiry_date = current_date - 3 where id = v_batch;
  set local role authenticated;
  v_result := public.refund_sale(v_sale,jsonb_build_array(jsonb_build_object('sale_item_id',v_item,'qty',2)),
    'Expired batch','cash',v_manager,'3141');
  assert exists (select 1 from public.refund_items where refund_id = (v_result ->> 'refund_id')::uuid and not restocked),
    'expired stock was incorrectly restocked';
  v_checks := v_checks + 1;
  assert not exists (select 1 from public.check_stock_integrity() where batch_id = v_batch),
    'void or refund corrupted the stock ledger';
  v_checks := v_checks + 1;
  reset role;
  raise exception 'PASS: % checks',v_checks;
end $$;
