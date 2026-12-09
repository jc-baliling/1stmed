begin;

create table if not exists public.registers (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches (id),
  name text not null check (length(btrim(name)) > 0),
  is_active boolean not null default true,
  config jsonb not null default
    '{"print_mode":"browser","paper_width":80,"auto_print":true,"open_drawer_on_cash":false}'
    check (jsonb_typeof(config) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (branch_id, name),
  unique (id, branch_id)
);

create table if not exists public.shifts (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches (id),
  register_id uuid not null,
  cashier_id uuid not null references public.profiles (id),
  status text not null default 'open' check (status in ('open', 'closed')),
  opened_at timestamptz not null default now(),
  opening_cash numeric(12,2) not null check (opening_cash between 0 and 9999999999.99),
  closed_at timestamptz,
  expected_cash numeric(12,2),
  counted_cash numeric(12,2) check (counted_cash between 0 and 9999999999.99),
  variance numeric(12,2),
  denominations jsonb check (jsonb_typeof(denominations) = 'object'),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (register_id, branch_id) references public.registers (id, branch_id),
  unique (id, branch_id),
  check (
    (status = 'open' and closed_at is null and expected_cash is null and counted_cash is null and variance is null)
    or (status = 'closed' and closed_at is not null and expected_cash is not null and counted_cash is not null and variance is not null)
  )
);

create unique index if not exists shifts_one_open_cashier
  on public.shifts (cashier_id) where status = 'open';
create unique index if not exists shifts_one_open_register
  on public.shifts (register_id) where status = 'open';
create index if not exists shifts_branch_opened_at on public.shifts (branch_id, opened_at desc);
create index if not exists shifts_cashier_opened_at on public.shifts (cashier_id, opened_at desc);

create table if not exists public.cash_movements (
  id uuid primary key default gen_random_uuid(),
  shift_id uuid not null,
  branch_id uuid not null references public.branches (id),
  type text not null check (type in ('pay_in', 'pay_out', 'drop')),
  amount numeric(12,2) not null check (amount > 0 and amount <= 9999999999.99),
  reason text not null check (length(btrim(reason)) > 0),
  created_by uuid not null references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (shift_id, branch_id) references public.shifts (id, branch_id)
);

create index if not exists cash_movements_shift_created_at
  on public.cash_movements (shift_id, created_at);

do $$
declare
  v_table text;
begin
  foreach v_table in array array['registers', 'shifts', 'cash_movements'] loop
    execute format('alter table public.%I enable row level security', v_table);
    execute format('revoke all on public.%I from public, anon, authenticated', v_table);
    execute format('grant select on public.%I to authenticated', v_table);
    execute format('drop trigger if exists set_updated_at on public.%I', v_table);
    execute format('create trigger set_updated_at before update on public.%I
      for each row execute function public.set_updated_at()', v_table);
    execute format('drop trigger if exists audit_changes on public.%I', v_table);
    execute format('create trigger audit_changes after insert or update or delete on public.%I
      for each row execute function public.write_audit_log()', v_table);
  end loop;
end $$;

grant insert, update, delete on public.registers to authenticated;
drop policy if exists registers_read on public.registers;
create policy registers_read on public.registers for select to authenticated
  using ((select public.jwt_role()) = 'owner' or branch_id = (select public.jwt_branch()));
drop policy if exists registers_manage on public.registers;
create policy registers_manage on public.registers for all to authenticated
  using (
    (select public.jwt_role()) = 'owner'
    or ((select public.jwt_role()) = 'manager' and branch_id = (select public.jwt_branch()))
  )
  with check (
    (select public.jwt_role()) = 'owner'
    or ((select public.jwt_role()) = 'manager' and branch_id = (select public.jwt_branch()))
  );

drop policy if exists shifts_read on public.shifts;
create policy shifts_read on public.shifts for select to authenticated
  using (
    (select public.jwt_role()) = 'owner'
    or (
      branch_id = (select public.jwt_branch())
      and (
        (select public.jwt_role()) in ('pharmacist', 'manager')
        or ((select public.jwt_role()) = 'cashier' and cashier_id = (select auth.uid()))
      )
    )
  );

drop policy if exists cash_movements_read on public.cash_movements;
create policy cash_movements_read on public.cash_movements for select to authenticated
  using (exists (select 1 from public.shifts where id = cash_movements.shift_id));

-- Some hosted schemas use a different constraint or index for global settings.
lock table public.settings in share row exclusive mode;
insert into public.settings (branch_id, key, value)
select null, defaults.key, defaults.value::jsonb
from (values
  ('vat_rate', '12'),
  ('prices_include_vat', 'true'),
  ('senior_pwd', '{"enabled":true,"rate":20,"vat_exempt":true}'),
  ('manual_discount_caps', '{"cashier":5,"pharmacist":5,"manager":20,"owner":100}'),
  ('pin_lockout', '{"attempts":5,"minutes":10}'),
  ('blind_cash_count', 'true'),
  ('receipt_header_lines', '[]'),
  ('receipt_footer', '"Thank you!"'),
  ('receipt_legal_text', '""'),
  ('void_requires_open_shift', 'true'),
  ('refund_window_days', '7')
) as defaults(key, value)
where not exists (
  select 1 from public.settings existing
  where existing.branch_id is null and existing.key = defaults.key
)
on conflict do nothing;

create or replace function public.open_shift(
  p_register_id uuid, p_opening_cash numeric, p_branch_id uuid default null
) returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_role text := coalesce(public.jwt_role(), '');
  v_branch uuid := case when v_role = 'owner' then p_branch_id else public.jwt_branch() end;
  v_shift uuid;
  v_constraint text;
begin
  if auth.uid() is null or v_role not in ('cashier', 'pharmacist', 'manager', 'owner')
    or v_branch is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  perform 1 from public.registers register
  join public.branches branch on branch.id = register.branch_id
  where register.id = p_register_id and register.branch_id = v_branch
    and register.is_active and branch.is_active
  for share of register, branch;
  if not found then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  if p_opening_cash is null or p_opening_cash not between 0 and 9999999999.99
    or p_opening_cash <> round(p_opening_cash, 2) then
    raise exception 'invalid_opening_cash' using errcode = '22023';
  end if;

  insert into public.shifts (branch_id, register_id, cashier_id, opening_cash)
  values (v_branch, p_register_id, auth.uid(), p_opening_cash) returning id into v_shift;
  return v_shift;
exception when unique_violation then
  get stacked diagnostics v_constraint = constraint_name;
  if v_constraint = 'shifts_one_open_cashier' then
    raise exception 'shift_already_open' using errcode = '23505';
  elsif v_constraint = 'shifts_one_open_register' then
    raise exception 'register_in_use' using errcode = '23505';
  end if;
  raise;
end $$;

create or replace function public.record_cash_movement(
  p_shift_id uuid, p_type text, p_amount numeric, p_reason text
) returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_role text := coalesce(public.jwt_role(), '');
  v_shift public.shifts;
  v_movement uuid;
begin
  if auth.uid() is null or v_role not in ('cashier', 'pharmacist', 'manager', 'owner') then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select * into v_shift from public.shifts
  where id = p_shift_id and cashier_id = auth.uid()
    and (v_role = 'owner' or branch_id = public.jwt_branch())
  for update;
  if not found then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_shift.status <> 'open' then
    raise exception 'shift_required';
  end if;
  if p_type is null or p_type not in ('pay_in', 'pay_out', 'drop')
    or p_amount is null or p_amount <= 0 or p_amount > 9999999999.99
    or p_amount <> round(p_amount, 2) or coalesce(btrim(p_reason), '') = '' then
    raise exception 'invalid_cash_movement' using errcode = '22023';
  end if;

  insert into public.cash_movements (shift_id, branch_id, type, amount, reason, created_by)
  values (p_shift_id, v_shift.branch_id, p_type, p_amount, btrim(p_reason), auth.uid())
  returning id into v_movement;
  return v_movement;
end $$;

-- The sales migration replaces this helper with aggregates over the sales tables.
create or replace function public._shift_sales_totals(p_shift_id uuid)
returns jsonb
language sql stable
set search_path = ''
as $$
  select '{
    "sale_count":0,"subtotal":0,"vat_exemption_amount":0,"discount_total":0,
    "grand_total":0,"vatable_sales":0,"vat_exempt_sales":0,"zero_rated_sales":0,"vat_amount":0,
    "payments":{"cash":0,"card":0,"gcash":0,"maya":0,"bank_transfer":0},
    "voids":{"count":0,"amount":0},"refunds":{"count":0,"amount":0},"cash_refunds":0
  }'::jsonb;
$$;

create or replace function public._shift_report(p_shift public.shifts, p_reveal_cash boolean)
returns jsonb
language sql stable
set search_path = ''
as $$
  with cash as (
    select
      coalesce(sum(amount) filter (where type = 'pay_in'), 0) as pay_in,
      coalesce(sum(amount) filter (where type = 'pay_out'), 0) as pay_out,
      coalesce(sum(amount) filter (where type = 'drop'), 0) as drops
    from public.cash_movements where shift_id = p_shift.id
  ), sales as (
    select public._shift_sales_totals(p_shift.id) as totals
  )
  select sales.totals || jsonb_build_object(
    'shift', to_jsonb(p_shift),
    'cash_movements', jsonb_build_object('pay_in', cash.pay_in, 'pay_out', cash.pay_out, 'drop', cash.drops),
    'expected_cash', case when p_reveal_cash then coalesce(
      p_shift.expected_cash,
      p_shift.opening_cash + (sales.totals #>> '{payments,cash}')::numeric
        - (sales.totals ->> 'cash_refunds')::numeric + cash.pay_in - cash.pay_out - cash.drops
    ) end,
    'counted_cash', p_shift.counted_cash,
    'variance', p_shift.variance
  )
  from cash cross join sales;
$$;

create or replace function public.get_shift_report(p_shift_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_role text := coalesce(public.jwt_role(), '');
  v_shift public.shifts;
begin
  if auth.uid() is null or v_role not in ('cashier', 'pharmacist', 'manager', 'owner') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_shift from public.shifts where id = p_shift_id and (
    v_role = 'owner' or (branch_id = public.jwt_branch()
      and (v_role in ('manager', 'pharmacist') or cashier_id = auth.uid()))
  );
  if not found then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  return public._shift_report(v_shift, v_shift.status = 'closed'
    or public.get_setting('blind_cash_count', v_shift.branch_id, 'true') = 'false'::jsonb);
end $$;

create or replace function public.close_shift(
  p_shift_id uuid, p_counted_cash numeric, p_denominations jsonb, p_notes text
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_role text := coalesce(public.jwt_role(), '');
  v_shift public.shifts;
  v_expected numeric;
begin
  if auth.uid() is null or v_role not in ('cashier', 'pharmacist', 'manager', 'owner') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_shift from public.shifts where id = p_shift_id and (
    v_role = 'owner' or (branch_id = public.jwt_branch()
      and (v_role = 'manager' or cashier_id = auth.uid()))
  ) for update;
  if not found then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_shift.status <> 'open' then
    raise exception 'shift_required';
  end if;
  if p_counted_cash is null or p_counted_cash not between 0 and 9999999999.99
    or p_counted_cash <> round(p_counted_cash, 2)
    or (p_denominations is not null and jsonb_typeof(p_denominations) <> 'object') then
    raise exception 'invalid_cash_count' using errcode = '22023';
  end if;

  v_expected := (public._shift_report(v_shift, true) ->> 'expected_cash')::numeric;
  update public.shifts set
    status = 'closed', closed_at = clock_timestamp(), expected_cash = v_expected,
    counted_cash = p_counted_cash, variance = p_counted_cash - v_expected,
    denominations = p_denominations, notes = nullif(btrim(p_notes), '')
  where id = p_shift_id returning * into v_shift;

  return public._shift_report(v_shift, true);
end $$;

revoke all on function public._shift_sales_totals(uuid), public._shift_report(public.shifts, boolean)
from public, anon, authenticated;
revoke all on function public.open_shift(uuid, numeric, uuid),
  public.record_cash_movement(uuid, text, numeric, text), public.get_shift_report(uuid),
  public.close_shift(uuid, numeric, jsonb, text)
from public, anon, authenticated;
grant execute on function public.open_shift(uuid, numeric, uuid),
  public.record_cash_movement(uuid, text, numeric, text), public.get_shift_report(uuid),
  public.close_shift(uuid, numeric, jsonb, text)
to authenticated;

commit;
