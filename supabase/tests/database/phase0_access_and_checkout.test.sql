begin;
select plan(29);

select has_table('public', 'branches', 'branches table exists');
select has_table('public', 'profiles', 'profiles table exists');
select has_table('public', 'user_roles', 'user roles table exists');
select has_table('public', 'checkout_spike_requests', 'checkout request table exists');
select has_table('public', 'checkout_spike_stock', 'checkout stock table exists');

select ok((select relrowsecurity from pg_class where oid = 'public.branches'::regclass), 'branches has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.profiles'::regclass), 'profiles has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.user_roles'::regclass), 'user roles has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.checkout_spike_requests'::regclass), 'checkout requests has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.checkout_spike_stock'::regclass), 'checkout stock has RLS enabled');

select ok(not has_table_privilege('anon', 'public.branches', 'select'), 'anonymous users cannot read branches');
select ok(has_table_privilege('authenticated', 'public.branches', 'select'), 'authenticated users can query branches through RLS');
select ok(not has_table_privilege('authenticated', 'public.checkout_spike_requests', 'select'), 'authenticated users cannot read checkout records directly');
select ok(not has_table_privilege('authenticated', 'public.checkout_spike_stock', 'select'), 'authenticated users cannot read spike inventory directly');

select is(
  public.custom_access_token_hook(
    '{"user_id":"a0000000-0000-4000-8000-000000000001","claims":{"aud":"authenticated"}}'::jsonb
  ) #>> '{claims,app_role}',
  'cashier',
  'access token hook adds app_role'
);
select is(
  public.custom_access_token_hook(
    '{"user_id":"a0000000-0000-4000-8000-000000000001","claims":{"aud":"authenticated"}}'::jsonb
  ) #>> '{claims,branch_id}',
  'b0000000-0000-4000-8000-000000000001',
  'access token hook adds branch_id'
);

select set_config(
  'request.jwt.claims',
  '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","app_role":"cashier","branch_id":"b0000000-0000-4000-8000-000000000001"}',
  true
);
select is(public.jwt_role(), 'cashier', 'jwt_role reads the app_role claim');
select is(public.jwt_branch(), 'b0000000-0000-4000-8000-000000000001'::uuid, 'jwt_branch reads the branch_id claim');

set local role authenticated;
select is((select count(*)::integer from public.branches), 1, 'a user assigned to branch A cannot read branch B');
reset role;

select is(
  extensions.dblink_connect('phase0_checkout_a', 'host=127.0.0.1 port=5432 dbname=postgres user=postgres password=postgres'),
  'OK',
  'open independent checkout session A'
);
select is(
  extensions.dblink_connect('phase0_checkout_b', 'host=127.0.0.1 port=5432 dbname=postgres user=postgres password=postgres'),
  'OK',
  'open independent checkout session B'
);

select extensions.dblink_exec(
  'phase0_checkout_a',
  'set request.jwt.claims = ''{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","app_role":"cashier","branch_id":"b0000000-0000-4000-8000-000000000001"}'''
);
select extensions.dblink_exec(
  'phase0_checkout_b',
  'set request.jwt.claims = ''{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","app_role":"cashier","branch_id":"b0000000-0000-4000-8000-000000000001"}'''
);

select is(
  extensions.dblink_send_query(
    'phase0_checkout_a',
    'select public.checkout_sale(''{"product_id":"d0000000-0000-4000-8000-000000000001","quantity":1}'', ''c0000000-0000-4000-8000-000000000001'')::text'
  ),
  1,
  'session A starts checkout'
);
select pg_catalog.pg_sleep(0.15);
select is(
  extensions.dblink_send_query(
    'phase0_checkout_b',
    'select public.checkout_sale(''{"product_id":"d0000000-0000-4000-8000-000000000001","quantity":1}'', ''c0000000-0000-4000-8000-000000000002'')::text'
  ),
  1,
  'session B starts before session A releases the last unit'
);

select is(
  ((select result::jsonb ->> 'ok' from extensions.dblink_get_result('phase0_checkout_a') as result(result text)))::boolean,
  true,
  'one concurrent checkout reserves the last unit'
);
select is(
  ((select result::jsonb ->> 'ok' from extensions.dblink_get_result('phase0_checkout_b') as result(result text)))::boolean,
  false,
  'the other concurrent checkout is rejected'
);
select is(
  (select quantity from public.checkout_spike_stock where branch_id = 'b0000000-0000-4000-8000-000000000001' and product_id = 'd0000000-0000-4000-8000-000000000001'),
  0,
  'concurrent checkout never sells more than the available unit'
);

select is(
  public.checkout_sale(
    '{"product_id":"d0000000-0000-4000-8000-000000000001","quantity":1}'::jsonb,
    'c0000000-0000-4000-8000-000000000001'::uuid
  ) ->> 'ok',
  'true',
  'replaying the successful idempotency key returns the original result'
);

select is(extensions.dblink_disconnect('phase0_checkout_a'), 'OK', 'close checkout session A');
select is(extensions.dblink_disconnect('phase0_checkout_b'), 'OK', 'close checkout session B');

select * from finish();
rollback;
