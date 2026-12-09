begin;

create table if not exists public.prescribers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  prc_license_no text not null unique check (btrim(prc_license_no) <> ''),
  s2_license_no text,
  ptr_no text,
  clinic text,
  phone text,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.prescriptions (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  rx_no text not null,
  customer_id uuid not null references public.customers(id),
  prescriber_id uuid not null references public.prescribers(id),
  rx_date date not null,
  rx_type text not null check (rx_type in ('regular','controlled')),
  status text not null default 'pending' check (status in (
    'pending','verified','partially_dispensed','dispensed','expired','cancelled','rejected'
  )),
  image_paths text[] not null default '{}',
  notes text,
  valid_until date not null check (valid_until >= rx_date),
  verified_by uuid references public.profiles(id),
  verified_at timestamptz,
  reject_reason text,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (branch_id, rx_no)
);

create index if not exists prescriptions_branch_customer_idx
  on public.prescriptions(branch_id, customer_id, status, valid_until);
create index if not exists prescriptions_expiration_idx
  on public.prescriptions(branch_id, valid_until) where status in ('pending','verified','partially_dispensed');

create table if not exists public.prescription_items (
  id uuid primary key default gen_random_uuid(),
  prescription_id uuid not null references public.prescriptions(id),
  product_id uuid not null references public.products(id),
  prescribed_qty integer not null check (prescribed_qty > 0),
  directions text,
  refills_allowed integer not null default 0 check (refills_allowed >= 0),
  dispensed_qty bigint not null default 0 check (
    dispensed_qty between 0 and prescribed_qty::bigint * (1 + refills_allowed::bigint)
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists prescription_items_prescription_idx on public.prescription_items(prescription_id);

create table if not exists public.dispensing_logs (
  id uuid primary key default gen_random_uuid(),
  sale_item_id uuid not null references public.sale_items(id),
  prescription_item_id uuid references public.prescription_items(id),
  pharmacist_id uuid not null references public.profiles(id),
  counseling_done boolean not null,
  allergy_ack_reason text,
  substitution_note text,
  created_at timestamptz not null default now()
);
create index if not exists dispensing_logs_sale_item_idx on public.dispensing_logs(sale_item_id);
drop trigger if exists dispensing_logs_append_only on public.dispensing_logs;
create trigger dispensing_logs_append_only before update or delete or truncate on public.dispensing_logs
for each statement execute function public.block_ledger_changes();

alter table public.sale_items
  add column if not exists prescription_item_id uuid references public.prescription_items(id);
create index if not exists sale_items_prescription_item_idx on public.sale_items(prescription_item_id)
where prescription_item_id is not null;

create or replace function public._audit_prescription_record()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
  v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
  v_branch uuid := coalesce((v_new ->> 'branch_id')::uuid, (v_old ->> 'branch_id')::uuid);
  v_private text[] := array['notes','directions','image_paths','reject_reason','allergy_ack_reason','substitution_note'];
begin
  if tg_table_name = 'prescription_items' then
    select branch_id into v_branch from public.prescriptions
    where id = (coalesce(v_new, v_old) ->> 'prescription_id')::uuid;
  elsif tg_table_name = 'dispensing_logs' then
    select branch_id into v_branch from public.sale_items
    where id = (coalesce(v_new, v_old) ->> 'sale_item_id')::uuid;
  end if;
  insert into public.audit_logs(user_id, branch_id, action, table_name, row_id, old_values, new_values)
  values (auth.uid(), coalesce(v_branch, public.jwt_branch()), lower(tg_op), tg_table_name,
    (coalesce(v_new, v_old) ->> 'id')::uuid, v_old - v_private, v_new - v_private);
  return null;
end $$;
revoke all on function public._audit_prescription_record() from public, anon, authenticated;

do $$
declare
  v_table text;
begin
  foreach v_table in array array['prescribers','prescriptions','prescription_items','dispensing_logs'] loop
    execute format('alter table public.%I enable row level security', v_table);
    execute format('revoke all on public.%I from public, anon, authenticated', v_table);
    execute format('grant select on public.%I to authenticated', v_table);
    execute format('drop trigger if exists audit_changes on public.%I', v_table);
    execute format('create trigger audit_changes after insert or update or delete on public.%I
      for each row execute function public._audit_prescription_record()', v_table);
    if v_table <> 'dispensing_logs' then
      execute format('drop trigger if exists set_updated_at on public.%I', v_table);
      execute format('create trigger set_updated_at before update on public.%I
        for each row execute function public.set_updated_at()', v_table);
    end if;
  end loop;
end $$;

grant insert (name, prc_license_no, s2_license_no, ptr_no, clinic, phone, is_active) on public.prescribers to authenticated;
grant update (name, prc_license_no, s2_license_no, ptr_no, clinic, phone, is_active) on public.prescribers to authenticated;

drop policy if exists prescribers_read on public.prescribers;
create policy prescribers_read on public.prescribers for select to authenticated
  using ((select public.jwt_role()) in ('cashier','pharmacist','manager','owner'));
drop policy if exists prescribers_insert on public.prescribers;
create policy prescribers_insert on public.prescribers for insert to authenticated
  with check ((select public.jwt_role()) in ('pharmacist','manager','owner'));
drop policy if exists prescribers_update on public.prescribers;
create policy prescribers_update on public.prescribers for update to authenticated
  using ((select public.jwt_role()) in ('pharmacist','manager','owner'))
  with check ((select public.jwt_role()) in ('pharmacist','manager','owner'));
drop policy if exists prescriptions_read on public.prescriptions;
create policy prescriptions_read on public.prescriptions for select to authenticated using (
  (select public.jwt_role()) = 'owner'
  or ((select public.jwt_role()) in ('pharmacist','manager') and branch_id = (select public.jwt_branch()))
);
drop policy if exists prescription_items_read on public.prescription_items;
create policy prescription_items_read on public.prescription_items for select to authenticated
  using (exists (select 1 from public.prescriptions rx where rx.id = prescription_items.prescription_id));
drop policy if exists dispensing_logs_read on public.dispensing_logs;
create policy dispensing_logs_read on public.dispensing_logs for select to authenticated using (
  (select public.jwt_role()) in ('pharmacist','manager','owner')
  and exists (select 1 from public.sale_items item where item.id = dispensing_logs.sale_item_id)
);

lock table public.settings in share row exclusive mode;
insert into public.settings(branch_id,key,value)
select null, defaults.key, defaults.value
from (values
  ('rx_validity_days','{"rx":90,"controlled":30}'::jsonb),
  ('require_counseling','{"rx":true,"controlled":true,"pharmacist_only_otc":false}'::jsonb),
  ('allow_rx_refund','false'::jsonb),
  ('controlled_id_types','["Passport","Driver''s license","UMID","PhilID","Other government ID"]'::jsonb)
) as defaults(key,value)
where not exists (select 1 from public.settings current_setting_row
  where current_setting_row.branch_id is null and current_setting_row.key = defaults.key)
on conflict do nothing;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('rx-scans','rx-scans',false,5242880,array['image/jpeg','image/png','image/webp','application/pdf'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists rx_scan_upload on storage.objects;
create policy rx_scan_upload on storage.objects for insert to authenticated with check (
  bucket_id = 'rx-scans' and owner_id = (select auth.uid()::text)
  and (select public.jwt_role()) in ('cashier','pharmacist','manager','owner')
  and name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9]{4}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(jpg|jpeg|png|webp|pdf)$'
  and ((select public.jwt_role()) = 'owner' or split_part(name,'/',1) = (select public.jwt_branch()::text))
  and exists (select 1 from public.branches branch where branch.id::text = split_part(name,'/',1) and branch.is_active)
);
drop policy if exists rx_scan_upload_scope on storage.objects;
create policy rx_scan_upload_scope on storage.objects as restrictive for insert to public with check (
  bucket_id <> 'rx-scans' or (
    owner_id = (select auth.uid()::text) and (select public.jwt_role()) in ('cashier','pharmacist','manager','owner')
    and name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9]{4}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(jpg|jpeg|png|webp|pdf)$'
    and ((select public.jwt_role()) = 'owner' or split_part(name,'/',1) = (select public.jwt_branch()::text))
    and exists (select 1 from public.branches branch where branch.id::text = split_part(name,'/',1) and branch.is_active)
  )
);
drop policy if exists rx_scan_no_direct_read on storage.objects;
create policy rx_scan_no_direct_read on storage.objects as restrictive for select to anon, authenticated
  using (bucket_id <> 'rx-scans');
drop policy if exists rx_scan_no_direct_update on storage.objects;
create policy rx_scan_no_direct_update on storage.objects as restrictive for update to anon, authenticated
  using (bucket_id <> 'rx-scans') with check (bucket_id <> 'rx-scans');
drop policy if exists rx_scan_no_direct_delete on storage.objects;
create policy rx_scan_no_direct_delete on storage.objects as restrictive for delete to anon, authenticated
  using (bucket_id <> 'rx-scans');

create or replace function public._rx_branch(p_branch uuid)
returns uuid
language plpgsql stable
set search_path = ''
as $$
declare
  v_role text := coalesce(public.jwt_role(), '');
  v_branch uuid;
begin
  if auth.uid() is null or v_role not in ('cashier','pharmacist','manager','owner')
    or not exists (select 1 from public.profiles where id = auth.uid() and is_active) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_role = 'owner' then
    v_branch := p_branch;
    if v_branch is null then
      select branch_id into v_branch from public.shifts where cashier_id = auth.uid() and status = 'open';
    end if;
  else
    v_branch := public.jwt_branch();
  end if;
  if not exists (select 1 from public.branches where id = v_branch and is_active) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return v_branch;
end $$;

create or replace function public._licensed_pharmacist(p_user_id uuid)
returns boolean
language sql stable
set search_path = ''
as $$
  select exists (select 1 from public.profiles where id = p_user_id and is_active
    and is_licensed_pharmacist and coalesce(btrim(prc_license_no), '') <> '');
$$;

create or replace function public._rx_clinical_access()
returns void
language plpgsql stable
set search_path = ''
as $$
begin
  if auth.uid() is null or coalesce(public.jwt_role(), '') not in ('pharmacist','manager','owner')
    or not exists (select 1 from public.profiles where id = auth.uid() and is_active) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
end $$;

create or replace function public.create_prescription(p_payload jsonb)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_branch uuid := public._rx_branch((p_payload ->> 'branch_id')::uuid);
  v_customer uuid := (p_payload ->> 'customer_id')::uuid;
  v_prescriber uuid := (p_payload ->> 'prescriber_id')::uuid;
  v_date date := (p_payload ->> 'rx_date')::date;
  v_type text := coalesce(p_payload ->> 'rx_type', 'regular');
  v_items jsonb := p_payload -> 'items';
  v_scans jsonb := coalesce(p_payload -> 'image_paths', '[]');
  v_paths text[];
  v_today date;
  v_days integer;
  v_id uuid;
begin
  if v_date is null or not isfinite(v_date) or v_type not in ('regular','controlled')
    or jsonb_typeof(v_items) is distinct from 'array' or v_items = '[]'::jsonb
    or jsonb_typeof(v_scans) is distinct from 'array' then
    raise exception 'invalid_prescription' using errcode = '22023';
  end if;
  select (now() at time zone timezone)::date into v_today from public.branches where id = v_branch;
  if v_date > v_today then raise exception 'rx_date_in_future' using errcode = '22023'; end if;
  if not exists (select 1 from public.customers where id = v_customer and is_active and deleted_at is null)
    or not exists (select 1 from public.prescribers where id = v_prescriber and is_active) then
    raise exception 'invalid_prescription' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(v_items) as line(product_id uuid, prescribed_qty integer, refills_allowed integer)
    left join public.products product on product.id = line.product_id and product.is_active and product.deleted_at is null
    where product.id is null or product.rx_class not in ('rx','controlled')
      or line.prescribed_qty is null or line.prescribed_qty <= 0 or coalesce(line.refills_allowed,0) < 0
  ) then raise exception 'invalid_prescription_items' using errcode = '22023'; end if;
  if exists (select 1 from jsonb_to_recordset(v_items) as line(product_id uuid)
    join public.products product on product.id = line.product_id where product.rx_class = 'controlled') then
    v_type := 'controlled';
  end if;
  v_days := (public.get_setting('rx_validity_days', v_branch, '{"rx":90,"controlled":30}')
    ->> case when v_type = 'regular' then 'rx' else 'controlled' end)::integer;
  if v_days is null or v_days < 0 then raise exception 'invalid_rx_settings'; end if;
  select coalesce(array_agg(distinct scan.path), '{}'::text[]) into v_paths
  from jsonb_array_elements_text(v_scans) as scan(path);
  if exists (
    select 1 from unnest(v_paths) as scan(path)
    where scan.path is null or split_part(scan.path,'/',1) <> v_branch::text
      or not exists (
        select 1 from storage.objects object where object.bucket_id = 'rx-scans'
          and object.name = scan.path and object.owner_id = auth.uid()::text
      )
  ) then raise exception 'invalid_rx_scan' using errcode = '22023'; end if;

  insert into public.prescriptions(branch_id,rx_no,customer_id,prescriber_id,rx_date,rx_type,image_paths,notes,valid_until,created_by)
  values (v_branch,public.next_document_no(v_branch,'RX','RX'),v_customer,v_prescriber,v_date,v_type,
    v_paths,nullif(btrim(p_payload ->> 'notes'),''),v_date + v_days,auth.uid()) returning id into v_id;
  insert into public.prescription_items(prescription_id,product_id,prescribed_qty,directions,refills_allowed)
  select v_id,line.product_id,line.prescribed_qty,nullif(btrim(line.directions),''),coalesce(line.refills_allowed,0)
  from jsonb_to_recordset(v_items) as line(product_id uuid,prescribed_qty integer,directions text,refills_allowed integer);
  return v_id;
end $$;

create or replace function public.verify_prescription(p_prescription_id uuid,p_checklist jsonb)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_rx public.prescriptions;
  v_today date;
  v_check text;
begin
  if coalesce(public.jwt_role(), '') not in ('pharmacist','manager','owner')
    or not public._licensed_pharmacist(auth.uid()) then
    raise exception 'pharmacist_required' using errcode = '42501';
  end if;
  select * into v_rx from public.prescriptions where id = p_prescription_id
    and (public.jwt_role() = 'owner' or branch_id = public.jwt_branch()) for update;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  select (now() at time zone timezone)::date into v_today from public.branches where id = v_rx.branch_id;
  if v_rx.status = 'expired' or v_rx.valid_until < v_today then raise exception 'rx_expired'; end if;
  if v_rx.status <> 'pending' then raise exception 'rx_not_pending'; end if;
  foreach v_check in array array['patient_identified','prescriber_license_checked','dates_valid',
    'dose_and_quantity_reasonable','no_alterations'] loop
    if p_checklist -> v_check is distinct from 'true'::jsonb then raise exception 'rx_checklist_incomplete'; end if;
  end loop;
  if not exists (select 1 from public.prescribers where id = v_rx.prescriber_id and is_active) then
    raise exception 'prescriber_unavailable';
  end if;
  if v_rx.rx_type = 'controlled' then
    if not exists (select 1 from public.prescribers where id = v_rx.prescriber_id and coalesce(btrim(s2_license_no),'') <> '') then
      raise exception 'prescriber_s2_missing';
    end if;
    if p_checklist -> 'controlled_form_checked' is distinct from 'true'::jsonb then
      raise exception 'rx_checklist_incomplete';
    end if;
  end if;
  update public.prescriptions set status = 'verified', verified_by = auth.uid(), verified_at = clock_timestamp()
  where id = v_rx.id;
  return v_rx.id;
end $$;

create or replace function public.reject_prescription(p_id uuid,p_reason text)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  perform public._rx_clinical_access();
  if not public._licensed_pharmacist(auth.uid()) then raise exception 'pharmacist_required' using errcode = '42501'; end if;
  if coalesce(btrim(p_reason),'') = '' then raise exception 'reason_required'; end if;
  update public.prescriptions set status = 'rejected', reject_reason = btrim(p_reason)
  where id = p_id and status = 'pending' and (public.jwt_role() = 'owner' or branch_id = public.jwt_branch());
  if not found then raise exception 'rx_not_pending'; end if;
end $$;

create or replace function public.cancel_prescription(p_id uuid,p_reason text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_rx public.prescriptions;
begin
  perform public._rx_clinical_access();
  if coalesce(btrim(p_reason),'') = '' then raise exception 'reason_required'; end if;
  select * into v_rx from public.prescriptions where id = p_id
    and (public.jwt_role() = 'owner' or branch_id = public.jwt_branch()) for update;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  if v_rx.status not in ('pending','verified') or exists (
    select 1 from public.prescription_items where prescription_id = v_rx.id and dispensed_qty > 0
  ) then raise exception 'rx_not_cancellable'; end if;
  update public.prescriptions set status = 'cancelled', reject_reason = btrim(p_reason) where id = v_rx.id;
end $$;

create or replace function public._expire_prescriptions(p_branch uuid)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_changed integer;
begin
  update public.prescriptions rx set status = 'expired' from public.branches branch
  where rx.branch_id = branch.id and (p_branch is null or rx.branch_id = p_branch)
    and rx.status in ('pending','verified','partially_dispensed')
    and rx.valid_until < (now() at time zone branch.timezone)::date;
  get diagnostics v_changed = row_count;
  return v_changed;
end $$;

create or replace function public.expire_prescriptions()
returns integer
language plpgsql security definer
set search_path = ''
as $$
begin
  if auth.role() = 'service_role' then return public._expire_prescriptions(null); end if;
  perform public._rx_clinical_access();
  if public.jwt_role() = 'owner' then return public._expire_prescriptions(null); end if;
  return public._expire_prescriptions(public._rx_branch(null));
end $$;

create or replace function public.get_rx_availability(p_customer_id uuid)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_branch uuid := public._rx_branch(null);
  v_result jsonb;
begin
  perform public._expire_prescriptions(v_branch);
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',rx.id,'rx_no',rx.rx_no,'status',rx.status,'rx_type',rx.rx_type,'valid_until',rx.valid_until,'items',items.available
  ) order by rx.valid_until,rx.id), '[]') into v_result
  from public.prescriptions rx
  cross join lateral (
    select jsonb_agg(jsonb_build_object(
      'id',item.id,'product_id',item.product_id,'product_name',product.brand_name,
      'remaining_qty',item.prescribed_qty::bigint * (1 + item.refills_allowed::bigint) - item.dispensed_qty
    ) order by item.id) as available
    from public.prescription_items item join public.products product on product.id = item.product_id
    where item.prescription_id = rx.id and item.dispensed_qty < item.prescribed_qty::bigint * (1 + item.refills_allowed::bigint)
  ) items
  where rx.branch_id = v_branch and rx.customer_id = p_customer_id
    and rx.status in ('verified','partially_dispensed') and items.available is not null;
  return v_result;
end $$;

create or replace function public.authorize_rx_scan(p_prescription_id uuid,p_path text)
returns boolean
language plpgsql security definer
set search_path = ''
as $$
declare
  v_branch uuid;
begin
  perform public._rx_clinical_access();
  select branch_id into v_branch from public.prescriptions
  where id = p_prescription_id and p_path = any(image_paths)
    and (public.jwt_role() = 'owner' or branch_id = public.jwt_branch());
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  insert into public.phi_access_logs(user_id,branch_id,subject_type,subject_id,action)
  values (auth.uid(),v_branch,'prescription',p_prescription_id,'authorize_scan');
  return true;
end $$;

revoke all on function public._rx_branch(uuid), public._licensed_pharmacist(uuid), public._rx_clinical_access(),
  public._expire_prescriptions(uuid), public.create_prescription(jsonb), public.verify_prescription(uuid,jsonb),
  public.reject_prescription(uuid,text), public.cancel_prescription(uuid,text), public.get_rx_availability(uuid),
  public.expire_prescriptions(), public.authorize_rx_scan(uuid,text) from public, anon, authenticated;
grant execute on function public.create_prescription(jsonb), public.verify_prescription(uuid,jsonb),
  public.reject_prescription(uuid,text), public.cancel_prescription(uuid,text), public.get_rx_availability(uuid),
  public.expire_prescriptions(), public.authorize_rx_scan(uuid,text) to authenticated;
grant execute on function public.expire_prescriptions() to service_role;

commit;
