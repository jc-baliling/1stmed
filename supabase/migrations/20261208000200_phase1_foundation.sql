-- Phase 1 foundation: scoped admin data, audit trail, and guarded mutations.

create table public.settings (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid references public.branches (id) on delete cascade,
  key text not null check (length(trim(key)) between 1 and 80),
  value jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint settings_branch_key_unique unique nulls not distinct (branch_id, key)
);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  branch_id uuid references public.branches (id) on delete set null,
  action text not null,
  table_name text not null,
  row_id uuid,
  old_values jsonb,
  new_values jsonb,
  ip inet,
  created_at timestamptz not null default now()
);

create index settings_branch_id_idx on public.settings (branch_id);
create index audit_logs_branch_created_at_idx on public.audit_logs (branch_id, created_at desc);
create index audit_logs_user_id_idx on public.audit_logs (user_id);

alter table public.settings enable row level security;
alter table public.audit_logs enable row level security;

create policy profiles_select_self_or_owner on public.profiles
  for select to authenticated
  using (
    id = (select auth.uid())
    or (select public.jwt_role()) = 'owner'
  );

create policy user_roles_select_self_or_owner on public.user_roles
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or (select public.jwt_role()) = 'owner'
  );

create policy settings_select_branch on public.settings
  for select to authenticated
  using (
    branch_id is null
    or branch_id = (select public.jwt_branch())
    or (select public.jwt_role()) = 'owner'
  );

create policy audit_logs_select_owner on public.audit_logs
  for select to authenticated
  using ((select public.jwt_role()) = 'owner');

revoke all on public.settings, public.audit_logs from anon, authenticated;
grant select on public.settings, public.audit_logs to authenticated;
grant select on public.profiles, public.user_roles to authenticated;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger branches_set_updated_at
before update on public.branches
for each row execute function public.set_updated_at();

create trigger profiles_set_updated_at
before update on public.profiles
for each row execute function public.set_updated_at();

create trigger settings_set_updated_at
before update on public.settings
for each row execute function public.set_updated_at();

create or replace function public.write_audit_log()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  old_row jsonb;
  new_row jsonb;
  row_branch uuid;
  row_key uuid;
begin
  if tg_op <> 'INSERT' then old_row := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then new_row := to_jsonb(new); end if;

  row_branch := coalesce(
    nullif(new_row ->> 'branch_id', '')::uuid,
    nullif(old_row ->> 'branch_id', '')::uuid,
    case when tg_table_name = 'branches' then coalesce(
      nullif(new_row ->> 'id', '')::uuid,
      nullif(old_row ->> 'id', '')::uuid
    ) end
  );
  row_key := coalesce(
    nullif(new_row ->> 'id', '')::uuid,
    nullif(old_row ->> 'id', '')::uuid
  );

  insert into public.audit_logs (
    user_id, branch_id, action, table_name, row_id, old_values, new_values
  ) values (
    auth.uid(), row_branch, lower(tg_op), tg_table_name, row_key, old_row, new_row
  );

  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

create trigger branches_audit
after insert or update or delete on public.branches
for each row execute function public.write_audit_log();

create trigger user_roles_audit
after insert or update or delete on public.user_roles
for each row execute function public.write_audit_log();

create trigger settings_audit
after insert or update or delete on public.settings
for each row execute function public.write_audit_log();

revoke all on public.audit_logs from anon, authenticated;
grant select on public.audit_logs to authenticated;
revoke update, delete, truncate on public.audit_logs from anon, authenticated;

create or replace function public.save_branch(
  p_id uuid,
  p_name text,
  p_code text,
  p_address text,
  p_phone text,
  p_license_no text,
  p_pharmacist_in_charge text,
  p_tax_id text,
  p_timezone text,
  p_is_active boolean
)
returns public.branches
language plpgsql
security definer
set search_path = ''
as $$
declare
  saved public.branches;
begin
  if auth.uid() is null or public.jwt_role() <> 'owner' or not exists (
    select 1 from public.profiles p
    join public.user_roles r on r.user_id = p.id
    where p.id = auth.uid() and p.is_active and r.role = 'owner' and r.branch_id is null
  ) then
    raise exception 'Owner permission required' using errcode = '42501';
  end if;

  if nullif(trim(p_name), '') is null or nullif(trim(p_code), '') is null then
    raise exception 'Branch name and code are required' using errcode = '22023';
  end if;

  if p_id is null then
    insert into public.branches (
      name, code, address, phone, license_no, pharmacist_in_charge, tax_id, timezone, is_active
    ) values (
      trim(p_name), upper(trim(p_code)), nullif(trim(p_address), ''), nullif(trim(p_phone), ''),
      nullif(trim(p_license_no), ''), nullif(trim(p_pharmacist_in_charge), ''),
      nullif(trim(p_tax_id), ''), coalesce(nullif(trim(p_timezone), ''), 'Asia/Manila'),
      coalesce(p_is_active, true)
    ) returning * into saved;
  else
    update public.branches b
    set name = trim(p_name), code = upper(trim(p_code)), address = nullif(trim(p_address), ''),
        phone = nullif(trim(p_phone), ''), license_no = nullif(trim(p_license_no), ''),
        pharmacist_in_charge = nullif(trim(p_pharmacist_in_charge), ''),
        tax_id = nullif(trim(p_tax_id), ''),
        timezone = coalesce(nullif(trim(p_timezone), ''), 'Asia/Manila'),
        is_active = coalesce(p_is_active, b.is_active)
    where b.id = p_id
    returning * into saved;
    if not found then raise exception 'Branch not found' using errcode = 'P0002'; end if;
  end if;

  return saved;
end;
$$;

create or replace function public.set_user_access(
  p_user_id uuid,
  p_full_name text,
  p_home_branch_id uuid,
  p_role text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected_branch uuid;
begin
  if auth.uid() is null or public.jwt_role() <> 'owner' or not exists (
    select 1 from public.profiles p
    join public.user_roles r on r.user_id = p.id
    where p.id = auth.uid() and p.is_active and r.role = 'owner' and r.branch_id is null
  ) then
    raise exception 'Owner permission required' using errcode = '42501';
  end if;

  if p_role not in ('cashier', 'pharmacist', 'inventory_clerk', 'manager', 'owner')
     or nullif(trim(p_full_name), '') is null then
    raise exception 'A valid role and full name are required' using errcode = '22023';
  end if;

  if not exists (select 1 from auth.users u where u.id = p_user_id) then
    raise exception 'Invited auth user was not found' using errcode = 'P0002';
  end if;

  if not exists (select 1 from public.branches b where b.id = p_home_branch_id and b.is_active) then
    raise exception 'An active home branch is required' using errcode = '22023';
  end if;

  if p_role <> 'owner' and exists (
    select 1 from public.user_roles r where r.user_id = p_user_id and r.role = 'owner' and r.branch_id is null
  ) and not exists (
    select 1 from public.user_roles r
    join public.profiles p on p.id = r.user_id
    where r.role = 'owner' and r.branch_id is null and r.user_id <> p_user_id and p.is_active
  ) then
    raise exception 'Cannot remove the last active owner' using errcode = '42501';
  end if;

  insert into public.profiles (id, branch_id, full_name, is_active)
  values (p_user_id, p_home_branch_id, trim(p_full_name), true)
  on conflict (id) do update
    set branch_id = excluded.branch_id, full_name = excluded.full_name, is_active = true;

  delete from public.user_roles where user_id = p_user_id;
  insert into public.user_roles (user_id, role, branch_id)
  values (p_user_id, p_role, case when p_role = 'owner' then null else p_home_branch_id end);

  return jsonb_build_object('user_id', p_user_id, 'role', p_role, 'branch_id', p_home_branch_id);
end;
$$;

create or replace function public.save_setting(
  p_branch_id uuid,
  p_key text,
  p_value jsonb
)
returns public.settings
language plpgsql
security definer
set search_path = ''
as $$
declare
  saved public.settings;
begin
  if auth.uid() is null or public.jwt_role() <> 'owner' or not exists (
    select 1 from public.profiles p
    join public.user_roles r on r.user_id = p.id
    where p.id = auth.uid() and p.is_active and r.role = 'owner' and r.branch_id is null
  ) then
    raise exception 'Owner permission required' using errcode = '42501';
  end if;

  if p_key not in ('currency', 'timezone', 'receipt_footer') or p_value is null then
    raise exception 'Unsupported setting' using errcode = '22023';
  end if;

  if p_branch_id is not null and not exists (
    select 1 from public.branches b where b.id = p_branch_id and b.is_active
  ) then
    raise exception 'Active branch not found' using errcode = 'P0002';
  end if;

  insert into public.settings (branch_id, key, value)
  values (p_branch_id, p_key, p_value)
  on conflict on constraint settings_branch_key_unique
  do update set value = excluded.value
  returning * into saved;

  return saved;
end;
$$;

revoke all on function public.set_updated_at() from public, anon, authenticated;
revoke all on function public.write_audit_log() from public, anon, authenticated;
revoke all on function public.save_branch(uuid, text, text, text, text, text, text, text, text, boolean) from public, anon;
revoke all on function public.set_user_access(uuid, text, uuid, text) from public, anon;
revoke all on function public.save_setting(uuid, text, jsonb) from public, anon;
grant execute on function public.save_branch(uuid, text, text, text, text, text, text, text, text, boolean) to authenticated;
grant execute on function public.set_user_access(uuid, text, uuid, text) to authenticated;
grant execute on function public.save_setting(uuid, text, jsonb) to authenticated;
