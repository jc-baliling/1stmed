do $$
declare
  v_branch uuid := gen_random_uuid();
  v_cashier uuid := gen_random_uuid();
  v_manager uuid := gen_random_uuid();
  v_product uuid := gen_random_uuid();
  v_register uuid;
  v_batch uuid;
  v_key uuid := gen_random_uuid();
  v_payload jsonb;
  v_result jsonb;
  v_sale uuid;
  v_checks int := 0;
begin
  insert into auth.users(id,email) values
    (v_cashier,v_cashier || '@example.invalid'), (v_manager,v_manager || '@example.invalid');
  insert into public.branches(id,code,name) values
    (v_branch,'DA-' || left(v_branch::text,8),'Discount approval fixture');
  insert into public.profiles(id,branch_id,full_name,pin_hash) values
    (v_cashier,v_branch,'Cashier fixture',null),
    (v_manager,v_branch,'Manager fixture',extensions.crypt('3141',extensions.gen_salt('bf')));
  insert into public.user_roles(user_id,role,branch_id) values
    (v_cashier,'cashier',v_branch), (v_manager,'manager',v_branch);
  insert into public.settings(branch_id,key,value) values
    (v_branch,'pin_lockout','{"attempts":5,"minutes":10}'),
    (v_branch,'manual_discount_caps','{"cashier":5,"pharmacist":5,"manager":20,"owner":100}');
  insert into public.registers(branch_id,name)
    values (v_branch,'Discount register') returning id into v_register;
  insert into public.products(id,sku,brand_name,generic_name,selling_price,vat_type,rx_class)
    values (v_product,v_product::text,'Discount fixture','Fixture',100,'exempt','otc');
  insert into public.batches(branch_id,product_id,batch_no,expiry_date,cost_price)
    values (v_branch,v_product,'FIXTURE',current_date + 180,50) returning id into v_batch;
  insert into public.stock_movements(branch_id,product_id,batch_id,type,quantity)
    values (v_branch,v_product,v_batch,'purchase',10);

  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_cashier,'role','authenticated','app_role','cashier','branch_id',v_branch
  )::text,true);
  set local role authenticated;
  perform public.open_shift(v_register,0);
  v_payload := jsonb_build_object(
    'items',jsonb_build_array(jsonb_build_object('product_id',v_product,'qty',1,
      'manual_discount','{"type":"percent","value":5}'::jsonb)),
    'payments','[{"method":"cash","amount":95,"tendered":95}]'::jsonb
  );
  v_result := public.checkout_sale(v_payload,gen_random_uuid(),v_register);
  assert (v_result #>> '{totals,grand_total}')::numeric = 95, 'within-cap discount failed';
  v_checks := v_checks + 1;

  v_payload := jsonb_set(jsonb_set(jsonb_set(v_payload,'{items,0,manual_discount,value}','10'),
    '{payments,0,amount}','90'),'{payments,0,tendered}','90');
  begin
    perform public.checkout_sale(v_payload,v_key,v_register);
    raise exception 'unapproved discount succeeded';
  exception when raise_exception then
    assert sqlerrm = 'discount_cap_exceeded', 'wrong error for missing approval';
  end;
  v_checks := v_checks + 1;

  v_payload := v_payload || jsonb_build_object('approver',jsonb_build_object('user_id',v_manager,'pin','0000'));
  for v_try in 1..5 loop
    v_result := public.checkout_sale(v_payload,v_key,v_register);
    assert v_result ->> 'error' = 'discount_cap_exceeded', 'incorrect PIN did not reject sale';
  end loop;
  v_checks := v_checks + 1;
  assert (select count(*) from public.sales where branch_id = v_branch) = 1
    and (select quantity from public.stock_levels where batch_id = v_batch) = 9,
    'failed discount approval changed inventory or sales';
  v_checks := v_checks + 1;
  begin
    perform public.checkout_sale(jsonb_set(v_payload,'{approver,pin}','"3141"'),v_key,v_register);
    raise exception 'lockout was bypassed by checkout';
  exception when raise_exception then
    assert sqlerrm = 'pin_locked', 'wrong checkout lockout error';
  end;
  v_checks := v_checks + 1;
  reset role;
  assert (select count(*) from public.pin_attempts where user_id = v_manager and not success) = 5,
    'wrong PIN attempts were rolled back';
  v_checks := v_checks + 1;
  update public.pin_attempts set created_at = now() - interval '11 minutes' where user_id = v_manager;
  set local role authenticated;
  v_result := public.checkout_sale(jsonb_set(v_payload,'{approver,pin}','"3141"'),v_key,v_register);
  v_sale := (v_result ->> 'sale_id')::uuid;
  assert (v_result #>> '{totals,grand_total}')::numeric = 90
    and exists (select 1 from public.sale_discounts where sale_id = v_sale and approved_by = v_manager),
    'manager approval was not applied or recorded';
  v_checks := v_checks + 1;
  reset role;
  raise exception 'PASS: % checks',v_checks;
end $$;
