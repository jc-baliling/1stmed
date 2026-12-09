do $$
declare
  v_branch uuid := gen_random_uuid();
  v_other uuid := gen_random_uuid();
  v_user uuid := gen_random_uuid();
begin
  insert into auth.users(id,email) values(v_user,v_user || '@example.invalid');
  insert into public.branches(id,code,name) values
    (v_branch,'CE-' || left(v_branch::text,8),'Export fixture'),
    (v_other,'CE-' || left(v_other::text,8),'Foreign export fixture');
  insert into public.profiles(id,branch_id,full_name) values(v_user,v_branch,'Export Staff');
  set local role authenticated;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_user,'role','authenticated',
    'app_role','cashier','branch_id',v_branch)::text,true);
  begin
    perform public.authorize_controlled_export(v_branch);
    raise exception 'Cashier could authorize an export';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_user,'role','authenticated',
    'app_role','pharmacist','branch_id',v_branch)::text,true);
  begin
    perform public.authorize_controlled_export(v_other);
    raise exception 'Pharmacist could authorize a foreign branch export';
  exception when insufficient_privilege then null;
  end;
  perform public.authorize_controlled_export(v_branch);
  reset role;
  assert (select count(*) from public.phi_access_logs where user_id = v_user
    and branch_id = v_branch and subject_type = 'controlled_register'
    and subject_id = v_branch and action = 'export_csv') = 1,'Authorized export was not logged';
  assert not exists (select 1 from public.phi_access_logs where user_id = v_user
    and branch_id = v_other and action = 'export_csv'),'Denied export was logged as authorized';
  raise exception 'PASS: 4 checks';
end $$;
