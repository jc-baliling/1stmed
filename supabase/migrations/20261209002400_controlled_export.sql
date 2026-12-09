begin;

create or replace function public.authorize_controlled_export(p_branch uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_branch uuid;
begin
  if coalesce(public.jwt_role(), '') not in ('pharmacist','manager','owner') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_branch := public._rx_branch(p_branch);
  if p_branch is distinct from v_branch then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  insert into public.phi_access_logs(user_id, branch_id, subject_type, subject_id, action)
  values (auth.uid(), v_branch, 'controlled_register', v_branch, 'export_csv');
end $$;

revoke all on function public.authorize_controlled_export(uuid) from public, anon, authenticated;
grant execute on function public.authorize_controlled_export(uuid) to authenticated;

commit;
