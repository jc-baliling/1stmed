do $$
declare
  v_branch uuid := gen_random_uuid();
  v_foreign uuid := gen_random_uuid();
  v_actor uuid := gen_random_uuid();
  v_product uuid := gen_random_uuid();
  v_register uuid;
  v_config jsonb := '{"print_mode":"browser","paper_width":58,"auto_print":true,"open_drawer_on_cash":false}';
  v_checks int := 0;
begin
  insert into auth.users(id,email) values (v_actor,v_actor || '@example.invalid');
  insert into public.branches(id,code,name) values
    (v_branch,'PS-' || left(v_branch::text,8),'Settings fixture'),
    (v_foreign,'PT-' || left(v_foreign::text,8),'Foreign settings fixture');
  insert into public.products(id,sku,brand_name,generic_name,selling_price,vat_type,rx_class)
    values (v_product,v_product::text,'Eligibility fixture','Fixture',20,'exempt','otc');

  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_actor,'role','authenticated','app_role','cashier','branch_id',v_branch
  )::text,true);
  set local role authenticated;
  begin
    perform public.save_register(null,v_branch,'Fixture',true,v_config);
    raise exception 'cashier changed registers';
  exception when insufficient_privilege then null;
  end;
  v_checks := v_checks + 1;

  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_actor,'role','authenticated','app_role','manager','branch_id',v_branch
  )::text,true);
  v_register := public.save_register(null,v_branch,'Fixture',true,v_config);
  assert exists (select 1 from public.registers where id = v_register and config = v_config),
    'register config was not saved';
  v_checks := v_checks + 1;
  perform public.save_register(v_register,v_branch,'Updated fixture',false,v_config);
  assert exists (select 1 from public.registers where id = v_register and not is_active),
    'register was not deactivated';
  v_checks := v_checks + 1;
  perform public.delete_register(v_register);
  assert not exists (select 1 from public.registers where id = v_register), 'unused register was not deleted';
  v_checks := v_checks + 1;

  perform public.save_pos_setting(v_branch,'blind_cash_count','false');
  assert public.get_setting('blind_cash_count',v_branch,'true') = 'false'::jsonb,
    'branch setting was not saved';
  v_checks := v_checks + 1;
  begin
    perform public.save_pos_setting(v_foreign,'blind_cash_count','false');
    raise exception 'manager modified foreign branch settings';
  exception when insufficient_privilege then null;
  end;
  v_checks := v_checks + 1;
  begin
    perform public.save_pos_setting(v_branch,'prices_include_vat','false');
    raise exception 'exclusive VAT pricing was enabled';
  exception when invalid_parameter_value then null;
  end;
  v_checks := v_checks + 1;
  perform public.set_product_senior_pwd_eligible(v_product,false);
  assert (select not senior_pwd_eligible from public.products where id = v_product),
    'product eligibility was not saved';
  v_checks := v_checks + 1;
  reset role;
  raise exception 'PASS: % checks',v_checks;
end $$;
