-- Phase 0 foundation spike. checkout_sale is deliberately a concurrency and
-- idempotency stub; it does not create a sale or change money or stock.

create extension if not exists pgcrypto with schema extensions;

create table public.branches (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code text not null unique,
  address text,
  phone text,
  license_no text,
  pharmacist_in_charge text,
  tax_id text,
  timezone text not null default 'Asia/Manila',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  branch_id uuid not null references public.branches (id),
  full_name text not null,
  pin_hash text,
  is_active boolean not null default true,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  role text not null check (role in ('cashier', 'pharmacist', 'inventory_clerk', 'manager', 'owner')),
  branch_id uuid references public.branches (id),
  created_at timestamptz not null default now(),
  constraint user_roles_owner_branch check ((role = 'owner') = (branch_id is null)),
  constraint user_roles_assignment_unique unique nulls not distinct (user_id, role, branch_id)
);

create table public.settings (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid references public.branches (id),
  key text not null,
  value jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint settings_scope_key_unique unique nulls not distinct (branch_id, key)
);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  branch_id uuid references public.branches (id),
  action text not null,
  table_name text not null,
  row_id uuid,
  old_values jsonb,
  new_values jsonb,
  ip inet,
  created_at timestamptz not null default now()
);

create table public.checkout_spike_requests (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches (id),
  cashier_id uuid not null references auth.users (id),
  idempotency_key uuid not null unique,
  payload jsonb not null,
  result jsonb not null,
  created_at timestamptz not null default now()
);

create index profiles_branch_id_idx on public.profiles (branch_id);
create index user_roles_branch_id_idx on public.user_roles (branch_id);
create index settings_branch_id_idx on public.settings (branch_id);
create index audit_logs_branch_id_idx on public.audit_logs (branch_id);
create index checkout_spike_requests_branch_id_idx on public.checkout_spike_requests (branch_id);

create function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger branches_set_updated_at before update on public.branches
for each row execute function public.set_updated_at();
create trigger profiles_set_updated_at before update on public.profiles
for each row execute function public.set_updated_at();
create trigger settings_set_updated_at before update on public.settings
for each row execute function public.set_updated_at();

create function public.custom_access_token_hook(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  claims jsonb := event -> 'claims';
  selected_role text;
  selected_branch uuid;
begin
  select ur.role, coalesce(ur.branch_id, pr.branch_id)
    into selected_role, selected_branch
    from public.profiles as pr
    join public.user_roles as ur on ur.user_id = pr.id
   where pr.id = (event ->> 'user_id')::uuid
     and pr.is_active
   order by case ur.role
     when 'owner' then 1
     when 'manager' then 2
     when 'pharmacist' then 3
     when 'inventory_clerk' then 4
     else 5
   end
   limit 1;

  if selected_role is not null then
    claims := pg_catalog.jsonb_set(claims, '{app_role}', pg_catalog.to_jsonb(selected_role), true);
    claims := pg_catalog.jsonb_set(claims, '{branch_id}', coalesce(pg_catalog.to_jsonb(selected_branch), 'null'::jsonb), true);
  end if;

  return pg_catalog.jsonb_set(event, '{claims}', coalesce(claims, '{}'::jsonb), true);
end;
$$;

grant usage on schema public to supabase_auth_admin;
grant select on public.profiles, public.user_roles to supabase_auth_admin;
grant execute on function public.custom_access_token_hook(jsonb) to supabase_auth_admin;
revoke execute on function public.custom_access_token_hook(jsonb) from public, anon, authenticated;

alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
create policy profiles_auth_hook_select on public.profiles
  for select to supabase_auth_admin using (true);
create policy user_roles_auth_hook_select on public.user_roles
  for select to supabase_auth_admin using (true);

create function public.jwt_role()
returns text
language sql
stable
set search_path = ''
as $$ select auth.jwt() ->> 'app_role' $$;

create function public.jwt_branch()
returns uuid
language sql
stable
set search_path = ''
as $$ select nullif(auth.jwt() ->> 'branch_id', '')::uuid $$;

alter table public.branches enable row level security;
alter table public.settings enable row level security;
alter table public.audit_logs enable row level security;
alter table public.checkout_spike_requests enable row level security;

create policy branches_select_own on public.branches
  for select to authenticated
  using (id = (select public.jwt_branch()) or (select public.jwt_role()) = 'owner');
create policy settings_select_scope on public.settings
  for select to authenticated
  using (
    branch_id = (select public.jwt_branch())
    or (branch_id is null and (select public.jwt_role()) = 'owner')
    or (select public.jwt_role()) = 'owner'
  );
create policy audit_logs_select_owner on public.audit_logs
  for select to authenticated
  using ((select public.jwt_role()) = 'owner');

revoke all on public.branches, public.profiles, public.user_roles, public.settings,
  public.audit_logs, public.checkout_spike_requests from anon, authenticated;
grant select on public.branches, public.profiles, public.user_roles, public.settings,
  public.audit_logs to authenticated;
grant execute on function public.jwt_role(), public.jwt_branch() to authenticated;
revoke update, delete on public.audit_logs from anon, authenticated;

create function public.checkout_sale(p_payload jsonb, p_idempotency_key uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  request_user uuid := auth.uid();
  request_branch uuid := public.jwt_branch();
  request_role text := public.jwt_role();
  request_row public.checkout_spike_requests%rowtype;
begin
  if request_user is null or request_branch is null then
    raise exception 'An authenticated branch session is required';
  end if;
  if request_role not in ('cashier', 'pharmacist', 'manager', 'owner') then
    raise exception 'Role is not allowed to sell';
  end if;
  if not exists (
    select 1 from public.profiles as pr
    join public.user_roles as ur on ur.user_id = pr.id
    where pr.id = request_user
      and pr.is_active
      and ur.role = request_role
      and (ur.branch_id = request_branch or (ur.role = 'owner' and ur.branch_id is null))
  ) then
    raise exception 'Active branch role is required';
  end if;
  if p_idempotency_key is null or p_payload is null then
    raise exception 'Payload and idempotency key are required';
  end if;

  insert into public.checkout_spike_requests (
    branch_id, cashier_id, idempotency_key, payload, result
  ) values (
    request_branch,
    request_user,
    p_idempotency_key,
    p_payload,
    pg_catalog.jsonb_build_object('status', 'spike_recorded', 'idempotency_key', p_idempotency_key)
  ) on conflict (idempotency_key) do nothing;

  select * into request_row
  from public.checkout_spike_requests
  where idempotency_key = p_idempotency_key;

  if request_row.branch_id <> request_branch
     or request_row.cashier_id <> request_user
     or request_row.payload <> p_payload then
    raise exception 'Idempotency key was already used for a different request';
  end if;

  return request_row.result;
end;
$$;

revoke all on function public.checkout_sale(jsonb, uuid) from public, anon;
grant execute on function public.checkout_sale(jsonb, uuid) to authenticated;

comment on function public.checkout_sale(jsonb, uuid) is
  'Phase 0 spike only: proves authenticated role checks and idempotent concurrent requests; does not create a sale or update money or stock.';
