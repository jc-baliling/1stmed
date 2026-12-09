begin;

revoke select on public.profiles from public, anon, authenticated;
revoke select (pin_hash) on public.profiles from public, anon, authenticated;
grant select (id, branch_id, full_name, is_active, last_login_at, created_at, updated_at)
  on public.profiles to authenticated;

create or replace function public._manager_approvers(p_branch_id uuid, p_all_branches boolean)
returns table(user_id uuid, full_name text, role text)
language sql stable
set search_path = ''
as $$
  select distinct on (profile.id) profile.id, profile.full_name, assignment.role
  from public.profiles profile
  join public.user_roles assignment on assignment.user_id = profile.id
  where profile.is_active and profile.pin_hash is not null and (
    (assignment.role = 'owner' and assignment.branch_id is null)
    or (assignment.role = 'manager' and (p_all_branches or assignment.branch_id = p_branch_id))
  )
  order by profile.id, (assignment.role = 'owner') desc;
$$;

-- The caller holds the profile lock to serialize verification and PIN changes.
create or replace function public._assert_pin_unlocked(p_user_id uuid, p_branch_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_setting jsonb := public.get_setting('pin_lockout', p_branch_id, '{"attempts":5,"minutes":10}');
  v_attempts int := coalesce((v_setting ->> 'attempts')::int, 5);
  v_minutes int := coalesce((v_setting ->> 'minutes')::int, 10);
begin
  if v_attempts < 1 or v_minutes < 1 then raise exception 'invalid_pin_settings'; end if;
  if (
    select count(*) from public.pin_attempts
    where user_id = p_user_id and not success
      and created_at >= clock_timestamp() - make_interval(mins => v_minutes)
  ) >= v_attempts then
    raise exception 'pin_locked';
  end if;
end $$;

create or replace function public._verify_manager_pin(
  p_user_id uuid, p_pin text, p_branch_id uuid, p_all_branches boolean
) returns text
language plpgsql
set search_path = ''
as $$
declare
  v_role text;
  v_profile public.profiles;
  v_success boolean := false;
begin
  select approver.role into v_role from public._manager_approvers(p_branch_id, p_all_branches) approver
  where approver.user_id = p_user_id;
  if not found then return null; end if;
  select * into v_profile from public.profiles where id = p_user_id and is_active for update;
  if not found or v_profile.pin_hash is null then return null; end if;

  perform public._assert_pin_unlocked(p_user_id, coalesce(p_branch_id, v_profile.branch_id));
  if p_pin ~ '^[0-9]{4,8}$' then
    v_success := coalesce(extensions.crypt(p_pin, v_profile.pin_hash) = v_profile.pin_hash, false);
  end if;
  insert into public.pin_attempts (user_id, success, created_at)
  values (p_user_id, v_success, clock_timestamp());
  if v_success then return v_role; end if;
  return null;
end $$;

create or replace function public.verify_manager_pin(p_user_id uuid, p_pin text)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_role text := coalesce(public.jwt_role(), '');
  v_branch uuid := public.jwt_branch();
begin
  if auth.uid() is null or v_role not in ('cashier','pharmacist','manager','owner')
    or (v_role <> 'owner' and v_branch is null) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return public._verify_manager_pin(p_user_id, p_pin, v_branch, v_role = 'owner') is not null;
end $$;

create or replace function public.list_approvers()
returns table(user_id uuid, full_name text, role text)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_role text := coalesce(public.jwt_role(), '');
  v_branch uuid := public.jwt_branch();
begin
  if auth.uid() is null or v_role not in ('cashier','pharmacist','manager','owner')
    or (v_role <> 'owner' and v_branch is null) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select approver.user_id, approver.full_name, approver.role
    from public._manager_approvers(v_branch, v_role = 'owner') approver
    order by approver.full_name, approver.user_id;
end $$;

create or replace function public.set_my_pin(p_old_pin text, p_new_pin text)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_profile public.profiles;
  v_success boolean := false;
begin
  if auth.uid() is null then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_new_pin is null or p_new_pin !~ '^[0-9]{4,8}$' then
    raise exception 'invalid_pin' using errcode = '22023';
  end if;
  select * into v_profile from public.profiles where id = auth.uid() and is_active for update;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;

  if v_profile.pin_hash is not null then
    perform public._assert_pin_unlocked(v_profile.id, v_profile.branch_id);
    if p_old_pin ~ '^[0-9]{4,8}$' then
      v_success := coalesce(extensions.crypt(p_old_pin, v_profile.pin_hash) = v_profile.pin_hash, false);
    end if;
    insert into public.pin_attempts (user_id, success, created_at)
    values (v_profile.id, v_success, clock_timestamp());
    if not v_success then return false; end if;
  end if;
  update public.profiles
  set pin_hash = extensions.crypt(p_new_pin, extensions.gen_salt('bf'))
  where id = v_profile.id;
  return true;
end $$;

revoke all on function public._manager_approvers(uuid, boolean), public._assert_pin_unlocked(uuid, uuid),
  public._verify_manager_pin(uuid, text, uuid, boolean), public.verify_manager_pin(uuid, text),
  public.list_approvers(), public.set_my_pin(text, text)
from public, anon, authenticated;
grant execute on function public.verify_manager_pin(uuid, text),
  public.list_approvers(), public.set_my_pin(text, text)
to authenticated;

commit;
