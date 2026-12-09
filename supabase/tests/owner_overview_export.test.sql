do $$
declare
  v_branch uuid := gen_random_uuid();
  v_other uuid := gen_random_uuid();
  v_user uuid := gen_random_uuid();
  v_from timestamptz := '2093-08-21 00:00:00+08';
  v_to timestamptz := '2093-08-22 00:00:00+08';
begin
  insert into auth.users(id,email) values(v_user,v_user || '@example.invalid');
  insert into public.branches(id,code,name) values
    (v_branch,'OE-' || left(v_branch::text,8),'Overview export fixture'),
    (v_other,'OF-' || left(v_other::text,8),'Overview foreign fixture');
  insert into public.profiles(id,branch_id,full_name) values(v_user,v_branch,'Export fixture');
  set local role authenticated;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_user,'role','authenticated',
    'app_role','cashier','branch_id',v_branch)::text,true);
  begin
    perform public.log_owner_overview_export(v_from,v_to,v_branch);
    raise exception 'Cashier could log an overview export';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_user,'role','authenticated',
    'app_role','manager','branch_id',v_branch)::text,true);
  begin
    perform public.log_owner_overview_export(v_from,v_to,v_other);
    raise exception 'Manager could log a foreign branch export';
  exception when insufficient_privilege then null;
  end;
  perform public.log_owner_overview_export(v_from,v_to,v_branch);
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_user,'role','authenticated',
    'app_role','owner','branch_id',v_branch)::text,true);
  perform public.log_owner_overview_export(v_from,v_to);
  reset role;
  assert (select count(*) from public.audit_logs where user_id = v_user and table_name = 'owner_overview'
    and action = 'export_csv' and branch_id = v_branch
    and (new_values ->> 'from')::timestamptz = v_from and (new_values ->> 'to')::timestamptz = v_to) = 1,
    'Manager export scope or dates were not logged';
  assert (select count(*) from public.audit_logs where user_id = v_user and table_name = 'owner_overview'
    and action = 'export_csv' and branch_id is null and new_values ->> 'scope' = 'all') = 1,
    'All-branch owner export was not logged';
  raise exception 'PASS: 4 checks';
end $$;
