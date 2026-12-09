begin;

alter table public.profiles
  add column if not exists is_licensed_pharmacist boolean not null default false,
  add column if not exists prc_license_no text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conrelid = 'public.profiles'::regclass
      and conname = 'profiles_licensed_pharmacist_prc'
  ) then
    alter table public.profiles add constraint profiles_licensed_pharmacist_prc
      check (not is_licensed_pharmacist or coalesce(btrim(prc_license_no), '') <> '');
  end if;
end $$;

grant select (is_licensed_pharmacist, prc_license_no) on public.profiles to authenticated;
revoke insert, update on public.profiles from public, anon, authenticated;
revoke insert (is_licensed_pharmacist, prc_license_no) on public.profiles from public, anon, authenticated;
revoke update (is_licensed_pharmacist, prc_license_no) on public.profiles from public, anon, authenticated;

create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  phone text,
  email text,
  birthdate date,
  sex text,
  address text,
  consent_at timestamptz,
  consent_text_version text,
  senior_id_enc bytea,
  pwd_id_enc bytea,
  medical_notes_enc bytea,
  is_active boolean not null default true,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists customers_lower_name_trgm_idx on public.customers
  using gin (lower(name) extensions.gin_trgm_ops);
create index if not exists customers_phone_idx on public.customers(phone);

create table if not exists public.customer_allergies (
  id uuid primary key default gen_random_uuid(),
  customer_id uuid not null references public.customers(id),
  active_ingredient_id uuid not null references public.active_ingredients(id),
  reaction text,
  severity text not null check (severity in ('mild','moderate','severe')),
  noted_by uuid not null default auth.uid() references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (customer_id, active_ingredient_id)
);

create index if not exists customer_allergies_ingredient_idx on public.customer_allergies(active_ingredient_id);

create table if not exists public.phi_access_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  branch_id uuid not null references public.branches(id),
  subject_type text not null,
  subject_id uuid not null,
  action text not null,
  created_at timestamptz not null default now()
);

create index if not exists phi_access_logs_branch_created_idx on public.phi_access_logs(branch_id, created_at desc);
create index if not exists phi_access_logs_subject_idx on public.phi_access_logs(subject_type, subject_id, created_at desc);
drop trigger if exists phi_access_logs_append_only on public.phi_access_logs;
create trigger phi_access_logs_append_only before update or delete or truncate on public.phi_access_logs
for each statement execute function public.block_ledger_changes();

do $$
begin
  if not exists (
    select 1 from pg_constraint where conrelid = 'public.sales'::regclass and conname = 'sales_customer_fk'
  ) then
    alter table public.sales add constraint sales_customer_fk foreign key (customer_id) references public.customers(id);
  end if;
end $$;
create index if not exists sales_customer_idx on public.sales(customer_id) where customer_id is not null;

alter table public.customers enable row level security;
alter table public.customer_allergies enable row level security;
alter table public.phi_access_logs enable row level security;
revoke all on public.customers, public.customer_allergies, public.phi_access_logs from public, anon, authenticated;
grant select (id, name, phone, email, birthdate, sex, address, consent_at, consent_text_version,
  is_active, deleted_at, created_at, updated_at) on public.customers to authenticated;
grant insert (name, phone, email, birthdate, sex, address, consent_at, consent_text_version)
  on public.customers to authenticated;
grant update (name, phone, email, birthdate, sex, address, consent_at, consent_text_version, is_active, deleted_at)
  on public.customers to authenticated;
grant select, delete on public.customer_allergies to authenticated;
grant insert (customer_id, active_ingredient_id, reaction, severity, noted_by) on public.customer_allergies to authenticated;
grant update (reaction, severity) on public.customer_allergies to authenticated;
grant select on public.phi_access_logs to authenticated;

drop policy if exists customers_read on public.customers;
create policy customers_read on public.customers for select to authenticated
  using ((select public.jwt_role()) in ('cashier','pharmacist','manager','owner'));
drop policy if exists customers_create on public.customers;
create policy customers_create on public.customers for insert to authenticated
  with check ((select public.jwt_role()) in ('cashier','pharmacist','manager','owner'));
drop policy if exists customers_update on public.customers;
create policy customers_update on public.customers for update to authenticated
  using ((select public.jwt_role()) in ('pharmacist','manager','owner'))
  with check ((select public.jwt_role()) in ('pharmacist','manager','owner'));

drop policy if exists customer_allergies_read on public.customer_allergies;
create policy customer_allergies_read on public.customer_allergies for select to authenticated
  using ((select public.jwt_role()) in ('pharmacist','manager','owner'));
drop policy if exists customer_allergies_insert on public.customer_allergies;
create policy customer_allergies_insert on public.customer_allergies for insert to authenticated
  with check ((select public.jwt_role()) in ('pharmacist','manager','owner') and noted_by = (select auth.uid()));
drop policy if exists customer_allergies_update on public.customer_allergies;
create policy customer_allergies_update on public.customer_allergies for update to authenticated
  using ((select public.jwt_role()) in ('pharmacist','manager','owner'))
  with check ((select public.jwt_role()) in ('pharmacist','manager','owner'));
drop policy if exists customer_allergies_delete on public.customer_allergies;
create policy customer_allergies_delete on public.customer_allergies for delete to authenticated
  using ((select public.jwt_role()) in ('pharmacist','manager','owner'));

drop policy if exists phi_access_logs_read on public.phi_access_logs;
create policy phi_access_logs_read on public.phi_access_logs for select to authenticated
  using ((select public.jwt_role()) = 'owner' or (
    (select public.jwt_role()) in ('pharmacist','manager') and branch_id = (select public.jwt_branch())
  ));

create or replace function public._audit_customer_record()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_private_columns text[] := array['senior_id_enc','pwd_id_enc','medical_notes_enc','reaction'];
begin
  insert into public.audit_logs(user_id, branch_id, action, table_name, row_id, old_values, new_values)
  values (auth.uid(), public.jwt_branch(), lower(tg_op), tg_table_name,
    coalesce(new.id, old.id),
    case when tg_op <> 'INSERT' then to_jsonb(old) - v_private_columns end,
    case when tg_op <> 'DELETE' then to_jsonb(new) - v_private_columns end);
  return null;
end $$;
revoke all on function public._audit_customer_record() from public, anon, authenticated;

drop trigger if exists set_updated_at on public.customers;
create trigger set_updated_at before update on public.customers
for each row execute function public.set_updated_at();
drop trigger if exists set_updated_at on public.customer_allergies;
create trigger set_updated_at before update on public.customer_allergies
for each row execute function public.set_updated_at();
drop trigger if exists audit_changes on public.customers;
create trigger audit_changes after insert or update or delete on public.customers
for each row execute function public._audit_customer_record();
drop trigger if exists audit_changes on public.customer_allergies;
create trigger audit_changes after insert or update or delete on public.customer_allergies
for each row execute function public._audit_customer_record();

create or replace function public.set_pharmacist_license(p_user_id uuid, p_licensed boolean, p_prc_no text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_role text := coalesce(public.jwt_role(), '');
  v_prc text := nullif(btrim(p_prc_no), '');
  v_profile public.profiles;
begin
  if auth.uid() is null or v_role not in ('manager','owner')
    or not exists (select 1 from public.profiles where id = auth.uid() and is_active) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_licensed is null or (p_licensed and v_prc is null) then
    raise exception 'prc_license_required' using errcode = '22023';
  end if;
  select * into v_profile from public.profiles where id = p_user_id
    and (v_role = 'owner' or branch_id = public.jwt_branch()) for update;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.profiles set is_licensed_pharmacist = p_licensed, prc_license_no = v_prc
  where id = p_user_id;
  insert into public.audit_logs(user_id, branch_id, action, table_name, row_id, old_values, new_values)
  values (auth.uid(), v_profile.branch_id, 'update', 'profiles', p_user_id,
    jsonb_build_object('is_licensed_pharmacist', v_profile.is_licensed_pharmacist),
    jsonb_build_object('is_licensed_pharmacist', p_licensed, 'prc_license_changed', v_profile.prc_license_no is distinct from v_prc));
end $$;

create or replace function public._customer_phi_branch()
returns uuid
language plpgsql stable
set search_path = ''
as $$
declare
  v_role text := coalesce(public.jwt_role(), '');
  v_branch uuid;
begin
  if auth.uid() is null or v_role not in ('pharmacist','manager','owner') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select case when v_role = 'owner' then profile.branch_id else public.jwt_branch() end
  into v_branch from public.profiles profile where profile.id = auth.uid() and profile.is_active;
  if v_branch is null then raise exception 'forbidden' using errcode = '42501'; end if;
  return v_branch;
end $$;

create or replace function public._customer_phi_key()
returns text
language plpgsql stable
set search_path = ''
as $$
declare
  v_key text;
begin
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'phi_key';
  if coalesce(v_key, '') = '' then raise exception 'phi_key_missing'; end if;
  return v_key;
end $$;

create or replace function public.get_customer_sensitive(p_customer_id uuid)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_branch uuid := public._customer_phi_branch();
  v_customer public.customers;
  v_result jsonb;
  v_key text;
begin
  select * into v_customer from public.customers where id = p_customer_id and deleted_at is null;
  if not found then raise exception 'customer_unavailable'; end if;
  v_key := public._customer_phi_key();
  v_result := jsonb_build_object(
    'senior_id', extensions.pgp_sym_decrypt(v_customer.senior_id_enc, v_key),
    'pwd_id', extensions.pgp_sym_decrypt(v_customer.pwd_id_enc, v_key),
    'medical_notes', extensions.pgp_sym_decrypt(v_customer.medical_notes_enc, v_key)
  );
  insert into public.phi_access_logs(user_id, branch_id, subject_type, subject_id, action)
  values (auth.uid(), v_branch, 'customer', p_customer_id, 'read_sensitive');
  return v_result;
end $$;

create or replace function public.set_customer_sensitive(
  p_customer_id uuid, p_senior_id text, p_pwd_id text, p_notes text
) returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_branch uuid := public._customer_phi_branch();
  v_key text := public._customer_phi_key();
begin
  update public.customers
  set senior_id_enc = extensions.pgp_sym_encrypt(nullif(btrim(p_senior_id), ''), v_key, 'cipher-algo=aes256'),
      pwd_id_enc = extensions.pgp_sym_encrypt(nullif(btrim(p_pwd_id), ''), v_key, 'cipher-algo=aes256'),
      medical_notes_enc = extensions.pgp_sym_encrypt(nullif(btrim(p_notes), ''), v_key, 'cipher-algo=aes256')
  where id = p_customer_id and deleted_at is null;
  if not found then raise exception 'customer_unavailable'; end if;
  insert into public.phi_access_logs(user_id, branch_id, subject_type, subject_id, action)
  values (auth.uid(), v_branch, 'customer', p_customer_id, 'write_sensitive');
end $$;

create or replace function public.search_customers(q text, lim integer default 20)
returns table(id uuid, name text, phone text, birthdate date, has_allergies boolean)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_query text := lower(btrim(coalesce(q, '')));
  v_digits text := regexp_replace(v_query, '[^0-9]', '', 'g');
begin
  if auth.uid() is null or coalesce(public.jwt_role(), '') not in ('cashier','pharmacist','manager','owner') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
  select customer.id, customer.name, customer.phone, customer.birthdate,
    exists (select 1 from public.customer_allergies allergy where allergy.customer_id = customer.id)
  from public.customers customer
  where customer.is_active and customer.deleted_at is null and (
    v_query = '' or strpos(lower(customer.name), v_query) > 0
    or lower(customer.name) operator(extensions.%) v_query
    or (v_query ~ '^[+() 0-9-]+$' and v_digits <> ''
      and strpos(regexp_replace(coalesce(customer.phone, ''), '[^0-9]', '', 'g'), v_digits) > 0)
  )
  order by (lower(customer.name) = v_query) desc, extensions.similarity(lower(customer.name), v_query) desc,
    lower(customer.name), customer.id
  limit greatest(1, least(coalesce(lim, 20), 100));
end $$;

revoke all on function public._customer_phi_branch(), public._customer_phi_key(),
  public.get_customer_sensitive(uuid), public.set_customer_sensitive(uuid, text, text, text),
  public.set_pharmacist_license(uuid, boolean, text), public.search_customers(text, integer)
from public, anon, authenticated;
grant execute on function public.get_customer_sensitive(uuid), public.set_customer_sensitive(uuid, text, text, text),
  public.set_pharmacist_license(uuid, boolean, text), public.search_customers(text, integer) to authenticated;

commit;
