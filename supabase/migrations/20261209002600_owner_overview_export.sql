begin;

create or replace function public.log_owner_overview_export(
  p_from timestamptz,
  p_to timestamptz,
  p_branch_id uuid default null
)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_role text := coalesce(public.jwt_role(), '');
  v_user uuid := auth.uid();
begin
  if v_user is null or v_role not in ('owner','manager')
    or not exists (select 1 from public.profiles where id = v_user and is_active)
    or (v_role = 'manager' and (p_branch_id is null or p_branch_id is distinct from public.jwt_branch())) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to) or p_from >= p_to then
    raise exception 'invalid_overview_period' using errcode = '22023';
  end if;
  if p_branch_id is not null and not exists (select 1 from public.branches where id = p_branch_id) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  insert into public.audit_logs(user_id, branch_id, action, table_name, new_values)
  values (v_user, p_branch_id, 'export_csv', 'owner_overview',
    jsonb_build_object('from', p_from, 'to', p_to, 'scope', case when p_branch_id is null then 'all' else 'branch' end));
end;
$$;

revoke all on function public.log_owner_overview_export(timestamptz, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.log_owner_overview_export(timestamptz, timestamptz, uuid) to authenticated;

commit;
