do $$
declare
  v_branch uuid := gen_random_uuid();
  v_foreign uuid := gen_random_uuid();
  v_user uuid := gen_random_uuid();
  v_other uuid := gen_random_uuid();
  v_register uuid;
  v_register2 uuid;
  v_register3 uuid;
  v_shift uuid;
  v_shift2 uuid;
  v_shift3 uuid;
  v_sale uuid;
  v_hold uuid;
  v_table text;
  v_checks integer := 0;
begin
  insert into auth.users (id, email) values
    (v_user, v_user || '@example.invalid'), (v_other, v_other || '@example.invalid');
  insert into public.branches (id, code, name) values
    (v_branch, 'RA-' || left(v_branch::text, 8), 'POS test'),
    (v_foreign, 'RB-' || left(v_foreign::text, 8), 'POS foreign test');
  insert into public.profiles (id, branch_id, full_name) values
    (v_user, v_branch, 'Cashier fixture'), (v_other, v_branch, 'Other cashier fixture');
  insert into public.registers (branch_id, name) values (v_branch, 'First') returning id into v_register;
  insert into public.registers (branch_id, name) values (v_branch, 'Second') returning id into v_register2;
  insert into public.registers (branch_id, name) values (v_foreign, 'Foreign') returning id into v_register3;
  insert into public.shifts (branch_id, register_id, cashier_id, opening_cash)
    values (v_branch, v_register, v_user, 100) returning id into v_shift;
  insert into public.shifts (branch_id, register_id, cashier_id, opening_cash)
    values (v_branch, v_register2, v_other, 0) returning id into v_shift2;
  insert into public.shifts (branch_id, register_id, cashier_id, opening_cash, status, closed_at, expected_cash, counted_cash, variance)
    values (v_foreign, v_register3, v_other, 0, 'closed', now(), 0, 0, 0) returning id into v_shift3;
  insert into public.sales (branch_id, register_id, shift_id, cashier_id, receipt_no, subtotal, grand_total, amount_paid, idempotency_key)
  values (v_branch, v_register, v_shift, v_user, 'R-TEST-1', 50, 50, 50, gen_random_uuid())
  returning id into v_sale;
  insert into public.sales (branch_id, register_id, shift_id, cashier_id, receipt_no, subtotal, grand_total, amount_paid, idempotency_key)
  values (v_branch, v_register2, v_shift2, v_other, 'R-TEST-2', 25, 25, 25, gen_random_uuid()),
         (v_foreign, v_register3, v_shift3, v_other, 'R-TEST-3', 25, 25, 25, gen_random_uuid()),
         (v_branch, v_register, v_shift, v_user, 'R-VOID-1', 20, 20, 20, gen_random_uuid());
  insert into public.payments (sale_id, branch_id, shift_id, method, amount, tendered)
  select id, branch_id, shift_id, 'cash', grand_total, grand_total from public.sales
  where shift_id = v_shift and receipt_no in ('R-TEST-1', 'R-VOID-1');
  update public.sales set status = 'voided' where shift_id = v_shift and receipt_no = 'R-VOID-1';
  insert into public.refunds (sale_id, branch_id, shift_id, refund_no, reason, method, amount, approved_by, created_by)
  values (v_sale, v_branch, v_shift, 'RF-TEST', 'Fixture refund', 'cash', 5, v_other, v_user);

  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_user, 'role', 'authenticated', 'app_role', 'cashier', 'branch_id', v_branch
  )::text, true);
  set local role authenticated;
  assert (select count(*) from public.sales where branch_id in (v_branch, v_foreign)) = 2
    and (select count(*) from public.shifts where branch_id in (v_branch, v_foreign)) = 1,
    'cashier must see only own sales and shifts';
  v_checks := v_checks + 1;
  assert (public.close_shift(v_shift, 145, '{}', null) ->> 'expected_cash')::numeric = 145,
    'shift report must include cash sales less refunds and exclude voided sales';
  v_checks := v_checks + 1;
  insert into public.held_carts (branch_id, register_id, cashier_id, payload)
    values (v_branch, v_register, v_user, '{}') returning id into v_hold;
  assert found, 'cashier could not hold a cart';
  v_checks := v_checks + 1;
  begin
    insert into public.held_carts (branch_id, register_id, cashier_id, payload)
      values (v_foreign, v_register3, v_user, '{}');
    raise exception 'cashier held cart in foreign branch';
  exception when insufficient_privilege then null;
  end;
  v_checks := v_checks + 1;

  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_other, 'role', 'authenticated', 'app_role', 'pharmacist', 'branch_id', v_branch
  )::text, true);
  assert (select count(*) from public.sales where branch_id in (v_branch, v_foreign)) = 3,
    'pharmacist sales visibility must be branch-scoped';
  v_checks := v_checks + 1;
  update public.held_carts set label = 'Unauthorized' where id = v_hold;
  assert not found, 'non-creator could update held cart';
  v_checks := v_checks + 1;
  delete from public.held_carts where id = v_hold;
  assert found, 'branch pharmacist could not resume a held cart';
  v_checks := v_checks + 1;

  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_other, 'role', 'authenticated', 'app_role', 'manager', 'branch_id', v_branch
  )::text, true);
  assert (select count(*) from public.sales where branch_id in (v_branch, v_foreign)) = 3,
    'manager must see only branch sales';
  v_checks := v_checks + 1;
  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_other, 'role', 'authenticated', 'app_role', 'owner'
  )::text, true);
  assert (select count(*) from public.sales where branch_id in (v_branch, v_foreign)) = 4,
    'owner must see both branches';
  v_checks := v_checks + 1;
  foreach v_table in array array['sales', 'sale_items', 'payments', 'sale_discounts', 'refunds', 'refund_items', 'pin_attempts', 'held_carts'] loop
    assert exists (select 1 from pg_class where oid = to_regclass('public.' || v_table) and relrowsecurity),
      format('%s must have RLS enabled', v_table);
    assert not has_table_privilege('anon', 'public.' || v_table, 'SELECT, INSERT, UPDATE, DELETE'),
      format('anonymous role can access %s', v_table);
    if v_table <> 'held_carts' then
      assert not has_table_privilege('public.' || v_table, 'INSERT, UPDATE, DELETE'),
        format('authenticated role can directly write %s', v_table);
    end if;
    v_checks := v_checks + 1;
  end loop;
  assert not has_table_privilege('public.pin_attempts', 'SELECT'), 'PIN attempts must be private';
  v_checks := v_checks + 1;
  reset role;
  raise exception 'PASS: % checks', v_checks;
end $$;
