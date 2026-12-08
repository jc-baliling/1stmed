-- Phase 0 foundation spike. checkout_sale is deliberately a concurrency and
-- idempotency stub; it does not create a sale or change money or stock.

create extension if not exists pgcrypto with schema extensions;
create extension if not exists dblink with schema extensions;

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

create table public.checkout_spike_requests (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches (id),
  cashier_id uuid not null references auth.users (id),
  idempotency_key uuid not null unique,
  payload jsonb not null,
  result jsonb not null,
  created_at timestamptz not null default now()
);

create table public.checkout_spike_stock (
  branch_id uuid not null references public.branches (id),
  product_id uuid not null,
  quantity integer not null check (quantity >= 0),
  primary key (branch_id, product_id)
);

create index profiles_branch_id_idx on public.profiles (branch_id);
create index user_roles_branch_id_idx on public.user_roles (branch_id);
create index checkout_spike_requests_branch_id_idx on public.checkout_spike_requests (branch_id);
create index checkout_spike_stock_branch_id_idx on public.checkout_spike_stock (branch_id);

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
alter table public.checkout_spike_requests enable row level security;
alter table public.checkout_spike_stock enable row level security;

create policy branches_select_own on public.branches
  for select to authenticated
  using (id = (select public.jwt_branch()) or (select public.jwt_role()) = 'owner');
revoke all on public.branches, public.profiles, public.user_roles,
  public.checkout_spike_requests, public.checkout_spike_stock from anon, authenticated;
grant select on public.branches to authenticated;
grant execute on function public.jwt_role(), public.jwt_branch() to authenticated;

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
  product_id uuid;
  requested_quantity integer;
  available_quantity integer;
  checkout_result jsonb;
begin
  if request_user is null or request_branch is null then
    return pg_catalog.jsonb_build_object('ok', false, 'error', 'An authenticated branch session is required');
  end if;
  if coalesce(request_role, '') not in ('cashier', 'pharmacist', 'manager', 'owner') then
    return pg_catalog.jsonb_build_object('ok', false, 'error', 'Role is not allowed to sell');
  end if;
  if not exists (
    select 1 from public.profiles as pr
    join public.user_roles as ur on ur.user_id = pr.id
    where pr.id = request_user
      and pr.is_active
      and ur.role = request_role
      and (ur.branch_id = request_branch or (ur.role = 'owner' and ur.branch_id is null))
  ) then
    return pg_catalog.jsonb_build_object('ok', false, 'error', 'Active branch role is required');
  end if;
  if p_idempotency_key is null or p_payload is null then
    return pg_catalog.jsonb_build_object('ok', false, 'error', 'Payload and idempotency key are required');
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_idempotency_key::text, 0));

  select * into request_row
  from public.checkout_spike_requests
  where idempotency_key = p_idempotency_key;

  if found then
    if request_row.branch_id <> request_branch
       or request_row.cashier_id <> request_user
       or request_row.payload <> p_payload then
      return pg_catalog.jsonb_build_object('ok', false, 'error', 'Idempotency key was already used for a different request');
    end if;
    return request_row.result;
  end if;

  begin
    product_id := (p_payload ->> 'product_id')::uuid;
    requested_quantity := (p_payload ->> 'quantity')::integer;
  exception when others then
    return pg_catalog.jsonb_build_object('ok', false, 'error', 'Payload must include a product_id and positive integer quantity');
  end;

  if requested_quantity is null or requested_quantity < 1 then
    return pg_catalog.jsonb_build_object('ok', false, 'error', 'Quantity must be a positive integer');
  end if;

  select stock.quantity into available_quantity
  from public.checkout_spike_stock as stock
  where stock.branch_id = request_branch
    and stock.product_id = product_id
  for update;

  if not found or available_quantity < requested_quantity then
    return pg_catalog.jsonb_build_object('ok', false, 'error', 'Insufficient stock');
  end if;

  update public.checkout_spike_stock as stock
  set quantity = stock.quantity - requested_quantity
  where stock.branch_id = request_branch
    and stock.product_id = product_id;

  checkout_result := pg_catalog.jsonb_build_object(
    'ok', true,
    'status', 'spike_recorded',
    'idempotency_key', p_idempotency_key,
    'remaining_quantity', available_quantity - requested_quantity
  );

  insert into public.checkout_spike_requests (
    branch_id, cashier_id, idempotency_key, payload, result
  ) values (
    request_branch, request_user, p_idempotency_key, p_payload, checkout_result
  );

  -- Keep the inventory row locked long enough for the pgTAP concurrency test
  -- to overlap a second independent database session.
  perform pg_catalog.pg_sleep(1);
  return checkout_result;
end;
$$;

revoke all on function public.checkout_sale(jsonb, uuid) from public, anon;
grant execute on function public.checkout_sale(jsonb, uuid) to authenticated;

comment on function public.checkout_sale(jsonb, uuid) is
  'Phase 0 only: atomic inventory reservation and idempotency concurrency stub. It does not create a sale or handle money.';
