do $$
declare
  v_branch uuid := gen_random_uuid();
  v_other_branch uuid := gen_random_uuid();
  v_cashier uuid := gen_random_uuid();
  v_pharmacist uuid := gen_random_uuid();
  v_foreign uuid := gen_random_uuid();
  v_manager uuid := gen_random_uuid();
  v_customer uuid;
  v_prescriber uuid;
  v_rx uuid;
  v_product uuid := gen_random_uuid();
  v_roles text[] := array['pharmacist','manager','owner'];
  v_checks integer := 0;
begin
  insert into auth.users(id,email) values
    (v_cashier,v_cashier || '@example.invalid'), (v_pharmacist,v_pharmacist || '@example.invalid'),
    (v_foreign,v_foreign || '@example.invalid'), (v_manager,v_manager || '@example.invalid');
  insert into public.branches(id,code,name,timezone) values
    (v_branch,'LP-' || left(v_branch::text,8),'PIN fixture','Asia/Manila'),
    (v_other_branch,'LF-' || left(v_other_branch::text,8),'Foreign fixture','Asia/Manila');
  insert into public.profiles(id,branch_id,full_name,is_licensed_pharmacist,prc_license_no,pin_hash) values
    (v_cashier,v_branch,'Cashier fixture',false,null,null),
    (v_pharmacist,v_branch,'Licensed fixture',true,'TEST-PHARM',extensions.crypt('3141',extensions.gen_salt('bf'))),
    (v_foreign,v_other_branch,'Foreign licensed fixture',true,'TEST-FOREIGN',extensions.crypt('3141',extensions.gen_salt('bf'))),
    (v_manager,v_branch,'Manager without PRC',false,null,extensions.crypt('2718',extensions.gen_salt('bf')));
  insert into public.user_roles(user_id,role,branch_id) values
    (v_cashier,'cashier',v_branch), (v_pharmacist,'pharmacist',v_branch),
    (v_foreign,'pharmacist',v_other_branch), (v_manager,'manager',v_branch);
  insert into public.settings(branch_id,key,value) values
    (v_branch,'pin_lockout','{"attempts":5,"minutes":10}');
  insert into public.customers(name) values ('Synthetic PIN patient') returning id into v_customer;
  insert into public.prescribers(name,prc_license_no)
    values ('Synthetic prescriber',gen_random_uuid()::text) returning id into v_prescriber;
  insert into public.products(id,sku,brand_name,generic_name,selling_price,vat_type,rx_class)
    values(v_product,v_product::text,'Queue fixture','Synthetic',50,'exempt','rx');

  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_cashier,'role','authenticated','app_role','cashier','branch_id',v_branch
  )::text,true);
  set local role authenticated;
  assert exists (select 1 from public.list_pharmacists() where user_id = v_pharmacist)
    and not exists (select 1 from public.list_pharmacists() where user_id in (v_foreign,v_manager)),
    'pharmacist list included an unlicensed or foreign fixture';
  v_checks := v_checks + 1;
  assert public.verify_staff_pin(v_pharmacist,'3141',v_roles)
    and not public.verify_staff_pin(v_foreign,'3141',v_roles)
    and not public.verify_staff_pin(v_manager,'2718',v_roles),
    'pharmacist verification did not check license and branch';
  v_checks := v_checks + 1;
  assert public.verify_manager_pin(v_manager,'2718'),
    'manager discount approval should continue to accept unlicensed managers';
  v_checks := v_checks + 1;
  for v_try in 1..5 loop
    assert not public.verify_staff_pin(v_pharmacist,'0000',v_roles), 'wrong pharmacist PIN accepted';
  end loop;
  v_checks := v_checks + 1;
  begin
    perform public.verify_staff_pin(v_pharmacist,'3141',v_roles);
    raise exception 'locked pharmacist PIN was accepted';
  exception when raise_exception then
    assert sqlerrm = 'pin_locked', 'incorrect pharmacist lockout error';
  end;
  v_checks := v_checks + 1;

  v_rx := public.create_prescription(jsonb_build_object(
    'customer_id',v_customer,'prescriber_id',v_prescriber,'rx_date',(now() at time zone 'Asia/Manila')::date,
    'items',jsonb_build_array(jsonb_build_object('product_id',v_product,'prescribed_qty',1))
  ));
  assert not exists (select 1 from public.v_rx_queue where id = v_rx), 'cashier could see the clinical queue';
  v_checks := v_checks + 1;
  reset role;
  assert (select count(*) from public.pin_attempts where user_id = v_pharmacist and not success) = 5,
    'failed staff PIN attempts were not recorded';
  v_checks := v_checks + 1;
  update public.pin_attempts set created_at = now() - interval '11 minutes' where user_id = v_pharmacist;

  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_pharmacist,'role','authenticated','app_role','pharmacist','branch_id',v_branch
  )::text,true);
  set local role authenticated;
  assert public.verify_staff_pin(v_pharmacist,'3141',v_roles), 'expired lockout did not clear';
  v_checks := v_checks + 1;
  assert exists (select 1 from public.v_rx_queue where id = v_rx
    and customer_name = 'Synthetic PIN patient' and item_count = 1), 'licensed pharmacist could not load pending queue';
  v_checks := v_checks + 1;
  reset role;
  raise exception 'PASS: % checks',v_checks;
end $$;
