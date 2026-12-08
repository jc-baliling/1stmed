begin;
select plan(28);

select has_table('public', 'settings', 'settings table exists');
select has_table('public', 'audit_logs', 'audit logs table exists');

select ok((select relrowsecurity from pg_class where oid = 'public.settings'::regclass), 'settings has RLS enabled');
select ok((select relrowsecurity from pg_class where oid = 'public.audit_logs'::regclass), 'audit logs has RLS enabled');

select has_policy('public', 'settings', 'settings_select_branch', 'settings are scoped to a branch');
select has_policy('public', 'audit_logs', 'audit_logs_select_owner', 'audit logs are restricted to owners');
select has_policy('public', 'profiles', 'profiles_select_self_or_owner', 'profiles are visible to their user and owners');
select has_policy('public', 'user_roles', 'user_roles_select_self_or_owner', 'roles are visible to their user and owners');

select ok(not has_table_privilege('anon', 'public.settings', 'select'), 'anonymous users cannot read settings');
select ok(has_table_privilege('authenticated', 'public.settings', 'select'), 'authenticated settings reads pass through RLS');
select ok(not has_table_privilege('authenticated', 'public.settings', 'insert'), 'settings writes require an RPC');
select ok(not has_table_privilege('authenticated', 'public.settings', 'update'), 'settings updates require an RPC');
select ok(not has_table_privilege('authenticated', 'public.settings', 'delete'), 'settings deletes are unavailable to clients');

select ok(has_table_privilege('authenticated', 'public.audit_logs', 'select'), 'audit reads pass through RLS');
select ok(not has_table_privilege('authenticated', 'public.audit_logs', 'insert'), 'audit rows are trigger-written');
select ok(not has_table_privilege('authenticated', 'public.audit_logs', 'update'), 'audit rows cannot be updated');
select ok(not has_table_privilege('authenticated', 'public.audit_logs', 'delete'), 'audit rows cannot be deleted');

select ok(has_function_privilege('authenticated', 'public.save_branch(uuid,text,text,text,text,text,text,text,text,boolean)', 'execute'), 'authenticated users can invoke the guarded branch RPC');
select ok(has_function_privilege('authenticated', 'public.set_user_access(uuid,text,uuid,text)', 'execute'), 'authenticated users can invoke the guarded user access RPC');
select ok(has_function_privilege('authenticated', 'public.save_setting(uuid,text,jsonb)', 'execute'), 'authenticated users can invoke the guarded settings RPC');
select ok(not has_function_privilege('anon', 'public.save_branch(uuid,text,text,text,text,text,text,text,text,boolean)', 'execute'), 'anonymous users cannot invoke the branch RPC');

select has_trigger('public', 'settings', 'settings_set_updated_at', 'settings maintain updated_at');
select has_trigger('public', 'settings', 'settings_audit', 'settings changes are audited');
select has_trigger('public', 'branches', 'branches_audit', 'branch changes are audited');

insert into public.settings (branch_id, key, value)
values
  ('b0000000-0000-4000-8000-000000000001', 'phase1_visibility_test', '"branch-a"'::jsonb),
  ('b0000000-0000-4000-8000-000000000002', 'phase1_visibility_test', '"branch-b"'::jsonb);

select set_config(
  'request.jwt.claims',
  '{"sub":"a0000000-0000-4000-8000-000000000001","role":"authenticated","app_role":"cashier","branch_id":"b0000000-0000-4000-8000-000000000001"}',
  true
);
set local role authenticated;
select is((select count(*)::integer from public.profiles), 1, 'a cashier can read their own profile');
select is((select count(*)::integer from public.user_roles), 1, 'a cashier can read their own role');
select is((select count(*)::integer from public.settings where key = 'phase1_visibility_test'), 1, 'settings RLS exposes only the assigned branch setting');
select is((select count(*)::integer from public.audit_logs), 0, 'cashiers cannot read owner audit logs');
reset role;

select * from finish();
rollback;
