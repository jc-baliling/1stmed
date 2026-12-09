do $$
declare
  v_checks integer := 0;
  v_branch uuid := gen_random_uuid();
  v_other_branch uuid := gen_random_uuid();
  v_cashier uuid := gen_random_uuid();
  v_other_cashier uuid := gen_random_uuid();
  v_register uuid;
  v_register2 uuid;
  v_foreign_register uuid;
  v_shift uuid;
  v_report jsonb;
  v_suffix text := left(v_branch::text, 8);
begin
  insert into public.branches (id, name, code) values
    (v_branch, 'Shift test', 'SA-' || v_suffix),
    (v_other_branch, 'Foreign shift test', 'SB-' || v_suffix);
  insert into auth.users (id, email) values
    (v_cashier, v_cashier || '@example.invalid'),
    (v_other_cashier, v_other_cashier || '@example.invalid');
  insert into public.profiles (id, branch_id, full_name) values
    (v_cashier, v_branch, 'Shift test cashier'),
    (v_other_cashier, v_branch, 'Second shift test cashier');
  insert into public.registers (branch_id, name) values (v_branch, 'First') returning id into v_register;
  insert into public.registers (branch_id, name) values (v_branch, 'Second') returning id into v_register2;
  insert into public.registers (branch_id, name) values (v_other_branch, 'First') returning id into v_foreign_register;
  insert into public.settings (branch_id, key, value) values (v_branch, 'blind_cash_count', 'true');

  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_cashier, 'role', 'authenticated', 'app_role', 'cashier', 'branch_id', v_branch
  )::text, true);
  set local role authenticated;

  assert (select count(*) from public.registers) = 2, 'register reads must stay in branch';
  v_checks := v_checks + 1;
  begin
    perform public.open_shift(v_foreign_register, 100, v_other_branch);
    raise exception 'cashier opened a foreign register';
  exception when insufficient_privilege then null;
  end;
  v_checks := v_checks + 1;

  v_shift := public.open_shift(v_register, 100, v_other_branch);
  assert (select branch_id from public.shifts where id = v_shift) = v_branch,
    'cashier must use the JWT branch';
  v_checks := v_checks + 1;
  begin
    perform public.open_shift(v_register2, 100);
    raise exception 'cashier opened a second shift';
  exception when unique_violation then
    assert sqlerrm = 'shift_already_open', 'wrong duplicate cashier error';
  end;
  v_checks := v_checks + 1;

  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_other_cashier, 'role', 'authenticated', 'app_role', 'cashier', 'branch_id', v_branch
  )::text, true);
  assert (select count(*) from public.shifts where id = v_shift) = 0,
    'cashier can see another cashier shift';
  v_checks := v_checks + 1;
  begin
    perform public.open_shift(v_register, 100);
    raise exception 'second cashier opened an occupied register';
  exception when unique_violation then
    assert sqlerrm = 'register_in_use', 'wrong occupied register error';
  end;
  v_checks := v_checks + 1;
  begin
    perform public.record_cash_movement(v_shift, 'pay_in', 25, 'Unauthorized');
    raise exception 'second cashier modified another cashier shift';
  exception when insufficient_privilege then null;
  end;
  v_checks := v_checks + 1;

  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_cashier, 'role', 'authenticated', 'app_role', 'cashier', 'branch_id', v_branch
  )::text, true);
  perform public.record_cash_movement(v_shift, 'pay_in', 40, 'Float');
  perform public.record_cash_movement(v_shift, 'pay_out', 10, 'Pickup');
  perform public.record_cash_movement(v_shift, 'drop', 25, 'Safe');
  assert (select count(*) from public.cash_movements where shift_id = v_shift) = 3,
    'cash movements were not recorded';
  v_checks := v_checks + 1;
  assert not has_table_privilege('public.shifts', 'UPDATE')
     and not has_table_privilege('public.cash_movements', 'INSERT'),
    'authenticated role has direct shift or cash write access';
  v_checks := v_checks + 1;
  v_report := public.get_shift_report(v_shift);
  assert v_report -> 'expected_cash' = 'null'::jsonb, 'open blind count exposed expected cash';
  v_checks := v_checks + 1;
  v_report := public.close_shift(v_shift, 104, '{"100":1,"1":4}', 'Test count');
  assert (v_report ->> 'expected_cash')::numeric = 105, 'wrong expected cash';
  v_checks := v_checks + 1;
  assert (v_report ->> 'counted_cash')::numeric = 104
     and (v_report ->> 'variance')::numeric = -1, 'wrong closed count or variance';
  v_checks := v_checks + 1;
  assert public.get_shift_report(v_shift) = v_report, 'closed Z-report cannot be retrieved';
  v_checks := v_checks + 1;
  begin
    perform public.record_cash_movement(v_shift, 'pay_in', 10, 'Closed shift');
    raise exception 'closed shift accepted cash movement';
  exception when sqlstate 'P0001' then
    assert sqlerrm = 'shift_required', 'wrong closed shift error';
  end;
  v_checks := v_checks + 1;

  reset role;
  raise exception 'PASS: % checks', v_checks;
end $$;
