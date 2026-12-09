do $$
declare
  v_branch uuid := gen_random_uuid();
  v_foreign uuid := gen_random_uuid();
  v_cashier uuid := gen_random_uuid();
  v_manager uuid := gen_random_uuid();
  v_foreign_manager uuid := gen_random_uuid();
  v_checks integer := 0;
begin
  insert into auth.users(id,email) values
    (v_cashier,v_cashier || '@example.invalid'), (v_manager,v_manager || '@example.invalid'),
    (v_foreign_manager,v_foreign_manager || '@example.invalid');
  insert into public.branches(id,code,name) values
    (v_branch,'PA-' || left(v_branch::text,8),'PIN fixture'),
    (v_foreign,'PB-' || left(v_foreign::text,8),'Foreign PIN fixture');
  insert into public.profiles(id,branch_id,full_name,pin_hash) values
    (v_cashier,v_branch,'Cashier fixture',null),
    (v_manager,v_branch,'Manager fixture',extensions.crypt('3141',extensions.gen_salt('bf'))),
    (v_foreign_manager,v_foreign,'Foreign manager fixture',extensions.crypt('3141',extensions.gen_salt('bf')));
  insert into public.user_roles(user_id,role,branch_id) values
    (v_cashier,'cashier',v_branch), (v_manager,'manager',v_branch), (v_foreign_manager,'manager',v_foreign);
  insert into public.settings(branch_id,key,value)
    values (v_branch,'pin_lockout','{"attempts":5,"minutes":10}');

  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_cashier,'role','authenticated','app_role','cashier','branch_id',v_branch
  )::text,true);
  set local role authenticated;
  assert exists (select 1 from public.list_approvers() where user_id = v_manager)
    and not exists (select 1 from public.list_approvers() where user_id = v_foreign_manager),
    'approvers must exclude managers from other branches';
  v_checks := v_checks + 1;
  assert not has_column_privilege('public.profiles','pin_hash','SELECT')
    and not has_table_privilege('public.pin_attempts','SELECT'),
    'authenticated can read PIN secrets or attempts directly';
  v_checks := v_checks + 1;
  assert not public.verify_manager_pin(v_foreign_manager,'3141'), 'foreign manager PIN accepted';
  v_checks := v_checks + 1;
  assert public.verify_manager_pin(v_manager,'3141'), 'valid manager PIN rejected';
  v_checks := v_checks + 1;
  for v_try in 1..5 loop
    assert not public.verify_manager_pin(v_manager,'0000'), 'incorrect PIN accepted';
  end loop;
  v_checks := v_checks + 1;
  begin
    perform public.verify_manager_pin(v_manager,'3141');
    raise exception 'locked PIN accepted';
  exception when raise_exception then
    assert sqlerrm = 'pin_locked', 'wrong lockout error';
  end;
  v_checks := v_checks + 1;

  reset role;
  assert (select count(*) from public.pin_attempts where user_id = v_manager and not success) = 5,
    'wrong PIN attempts were not retained';
  v_checks := v_checks + 1;
  update public.pin_attempts set created_at = now() - interval '11 minutes' where user_id = v_manager;

  set local role authenticated;
  assert public.verify_manager_pin(v_manager,'3141'), 'expired lockout did not clear';
  v_checks := v_checks + 1;
  assert public.set_my_pin(null,'2718'), 'first-time PIN setup failed';
  v_checks := v_checks + 1;
  assert not public.set_my_pin('0000','1234'), 'incorrect current PIN accepted';
  v_checks := v_checks + 1;
  assert public.set_my_pin('2718','1234'), 'valid current PIN could not be changed';
  v_checks := v_checks + 1;
  reset role;
  assert (select pin_hash = extensions.crypt('1234',pin_hash) and pin_hash <> '1234'
    from public.profiles where id = v_cashier), 'replacement PIN was not hashed correctly';
  v_checks := v_checks + 1;
  raise exception 'PASS: % checks',v_checks;
end $$;
