begin;
select plan(18);

insert into auth.users (id, email, raw_app_meta_data, raw_user_meta_data)
values (
  'a0000000-0000-4000-8000-000000000001',
  'phase0-cashier@example.invalid',
  '{}'::jsonb,
  '{}'::jsonb
);
insert into public.branches (id, name, code)
values
  ('b0000000-0000-4000-8000-000000000001', 'Spike Branch A', 'SPIKE-A'),
  ('b0000000-0000-4000-8000-000000000002', 'Spike Branch B', 'SPIKE-B');
insert into public.profiles (id, branch_id, full_name)
values ('a0000000-0000-4000-8000-000000000001', 'b0000000-0000-4000-8000-000000000001', 'Phase 0 Cashier');
insert into public.user_roles (user_id, role, branch_id)
values ('a0000000-0000-4000-8000-000000000001', 'cashier', 'b0000000-0000-4000-8000-000000000001');

select has_table('public', 'branches', 'branches table exists');
select has_table('public', 'profiles', 'profiles table exists');
select has_table('public', 'user_roles', 'user roles table exists');
select has_table('public', 'checkout_spike_requests', 'checkout spike table exists');

select ok((select relrowsecurity from pg_class where oid = 'public.branches'::regclass), 'branches has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.profiles'::regclass), 'profiles has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.user_roles'::regclass), 'user roles has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.settings'::regclass), 'settings has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.audit_logs'::regclass), 'audit logs has RLS enabled');

select ok(not has_table_privilege('authenticated', 'public.checkout_spike_requests', 'select'), 'authenticated cannot read checkout records directly');
select ok(has_function_privilege('authenticated', 'public.checkout_sale(jsonb,uuid)', 'execute'), 'authenticated can invoke checkout through the RPC');

select is(
  public.custom_access_token_hook(
    '{"user_id":"a0000000-0000-4000-8000-000000000001","claims":{"aud":"authenticated"}}'::jsonb
  ) #>> '{claims,app_role}',
  'cashier',
  'access token hook adds the assigned app role'
);
select is(
  public.custom_access_token_hook(
    '{"user_id":"a0000000-0000-4000-8000-000000000001","claims":{"aud":"authenticated"}}'::jsonb
  ) #>> '{claims,branch_id}',
  'b0000000-0000-4000-8000-000000000001',
  'access token hook adds the assigned branch'
);

set local role authenticated;
select set_config(
  'request.jwt.claims',
  '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","app_role":"cashier","branch_id":"b0000000-0000-4000-8000-000000000001"}',
  true
);
select is(public.jwt_role(), 'cashier', 'JWT role helper reads app_role');
select is(public.jwt_branch(), 'b0000000-0000-4000-8000-000000000001'::uuid, 'JWT branch helper reads branch_id');
select is((select count(*)::integer from public.branches), 1, 'branch RLS isolates the cashier to their branch');
reset role;

select set_config(
  'request.jwt.claims',
  '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","app_role":"cashier","branch_id":"b0000000-0000-4000-8000-000000000001"}',
  true
);
select is(
  public.checkout_sale('{"items":[]}'::jsonb, 'c0000000-0000-4000-8000-000000000001'::uuid),
  public.checkout_sale('{"items":[]}'::jsonb, 'c0000000-0000-4000-8000-000000000001'::uuid),
  'checkout spike replay returns the same idempotent result'
);
select is((select count(*)::integer from public.checkout_spike_requests), 1, 'idempotent replay records one request');

select * from finish();
rollback;
