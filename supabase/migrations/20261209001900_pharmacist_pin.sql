begin;

create or replace function public._verify_staff_pin(
  p_user_id uuid, p_pin text, p_allowed_roles text[], p_branch_id uuid,
  p_all_branches boolean, p_requires_license boolean
) returns text
language plpgsql
set search_path = ''
as $$
declare
  v_role text;
  v_profile public.profiles;
  v_success boolean := false;
begin
  select assignment.role into v_role
  from public.user_roles assignment
  join public.profiles profile on profile.id = assignment.user_id
  where assignment.user_id = p_user_id and profile.is_active and profile.pin_hash is not null
    and assignment.role = any(p_allowed_roles)
    and (not p_requires_license or (
      profile.is_licensed_pharmacist and coalesce(btrim(profile.prc_license_no),'') <> ''
    ))
    and ((assignment.role = 'owner' and assignment.branch_id is null)
      or p_all_branches or assignment.branch_id = p_branch_id)
  order by (assignment.role = 'owner') desc, (assignment.role = 'manager') desc
  limit 1;
  if not found then return null; end if;

  select * into v_profile from public.profiles
  where id = p_user_id and is_active and pin_hash is not null
    and (not p_requires_license or (is_licensed_pharmacist and coalesce(btrim(prc_license_no),'') <> ''))
  for update;
  if not found then return null; end if;
  if not exists (
    select 1 from public.user_roles assignment where assignment.user_id = p_user_id and assignment.role = v_role
      and ((assignment.role = 'owner' and assignment.branch_id is null)
        or p_all_branches or assignment.branch_id = p_branch_id)
  ) then return null; end if;

  perform public._assert_pin_unlocked(p_user_id, coalesce(p_branch_id,v_profile.branch_id));
  if p_pin ~ '^[0-9]{4,8}$' then
    v_success := coalesce(extensions.crypt(p_pin,v_profile.pin_hash) = v_profile.pin_hash,false);
  end if;
  insert into public.pin_attempts(user_id,success,created_at)
  values (p_user_id,v_success,clock_timestamp());
  return case when v_success then v_role end;
end $$;

create or replace function public._verify_manager_pin(
  p_user_id uuid,p_pin text,p_branch_id uuid,p_all_branches boolean
) returns text
language sql
set search_path = ''
as $$
  select public._verify_staff_pin(p_user_id,p_pin,array['manager','owner'],p_branch_id,p_all_branches,false);
$$;

create or replace function public.verify_staff_pin(p_user_id uuid,p_pin text,p_allowed_roles text[])
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_role text := coalesce(public.jwt_role(),'');
  v_branch uuid := public.jwt_branch();
begin
  if auth.uid() is null or v_role not in ('cashier','pharmacist','manager','owner')
    or (v_role <> 'owner' and v_branch is null)
    or not exists (select 1 from public.profiles where id = auth.uid() and is_active) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if coalesce(cardinality(p_allowed_roles),0) = 0
    or (p_allowed_roles <@ array['pharmacist','manager','owner']) is distinct from true then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return public._verify_staff_pin(p_user_id,p_pin,p_allowed_roles,v_branch,v_role = 'owner',true) is not null;
end $$;

create or replace function public.list_pharmacists()
returns table(user_id uuid,full_name text,role text,prc_license_no text)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_role text := coalesce(public.jwt_role(),'');
  v_branch uuid := public.jwt_branch();
begin
  if auth.uid() is null or v_role not in ('cashier','pharmacist','manager','owner')
    or (v_role <> 'owner' and v_branch is null)
    or not exists (select 1 from public.profiles where id = auth.uid() and is_active) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
  select staff.id,staff.name,staff.assigned_role,staff.license from (
    select distinct on (profile.id) profile.id,profile.full_name as name,assignment.role as assigned_role,
      profile.prc_license_no as license
    from public.profiles profile join public.user_roles assignment on assignment.user_id = profile.id
    where profile.is_active and profile.is_licensed_pharmacist and profile.pin_hash is not null
      and coalesce(btrim(profile.prc_license_no),'') <> ''
      and assignment.role in ('pharmacist','manager','owner')
      and ((assignment.role = 'owner' and assignment.branch_id is null)
        or v_role = 'owner' or assignment.branch_id = v_branch)
    order by profile.id, (assignment.role = 'owner') desc, (assignment.role = 'manager') desc
  ) staff order by staff.name,staff.id;
end $$;

create or replace view public.v_rx_queue with (security_invoker = true) as
select rx.id,rx.branch_id,rx.rx_no,rx.rx_type,rx.created_at,rx.valid_until,
  customer.name as customer_name,prescriber.name as prescriber_name,
  greatest(0,floor(extract(epoch from (now()-rx.created_at))/60))::bigint as age_minutes,
  (select count(*) from public.prescription_items item where item.prescription_id = rx.id) as item_count
from public.prescriptions rx join public.customers customer on customer.id = rx.customer_id
join public.prescribers prescriber on prescriber.id = rx.prescriber_id
where rx.status = 'pending';

revoke all on public.v_rx_queue from public, anon, authenticated;
grant select on public.v_rx_queue to authenticated;
revoke all on function public._verify_staff_pin(uuid,text,text[],uuid,boolean,boolean),
  public._verify_manager_pin(uuid,text,uuid,boolean), public.verify_staff_pin(uuid,text,text[]),
  public.list_pharmacists() from public, anon, authenticated;
grant execute on function public.verify_staff_pin(uuid,text,text[]), public.list_pharmacists() to authenticated;

commit;
