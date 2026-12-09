begin;

alter table public.products add column if not exists senior_pwd_eligible boolean not null default true;
grant update (senior_pwd_eligible) on public.products to authenticated;

create unique index if not exists shifts_sale_identity
  on public.shifts (id, branch_id, register_id, cashier_id);

create table if not exists public.sales (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null,
  register_id uuid not null,
  shift_id uuid not null,
  cashier_id uuid not null,
  customer_id uuid,
  receipt_no text not null,
  status text not null default 'completed' check (status in ('completed','voided','refunded','partially_refunded')),
  subtotal numeric(12,2) not null,
  vat_exemption_amount numeric(12,2) not null default 0,
  discount_total numeric(12,2) not null default 0,
  vatable_sales numeric(12,2) not null default 0,
  vat_exempt_sales numeric(12,2) not null default 0,
  zero_rated_sales numeric(12,2) not null default 0,
  vat_amount numeric(12,2) not null default 0,
  grand_total numeric(12,2) not null,
  amount_paid numeric(12,2) not null,
  change_due numeric(12,2) not null default 0,
  idempotency_key uuid not null unique,
  source text not null default 'online',
  notes text,
  voided_at timestamptz,
  voided_by uuid references public.profiles(id),
  void_reason text,
  approved_by uuid references public.profiles(id),
  completed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (branch_id, receipt_no),
  unique (id, branch_id),
  unique (id, branch_id, shift_id),
  foreign key (shift_id, branch_id, register_id, cashier_id)
    references public.shifts(id, branch_id, register_id, cashier_id)
);

create index if not exists sales_branch_completed_idx on public.sales (branch_id, completed_at desc);
create index if not exists sales_cashier_completed_idx on public.sales (cashier_id, completed_at desc);
create index if not exists sales_shift_idx on public.sales (shift_id);

create table if not exists public.sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null,
  branch_id uuid not null,
  product_id uuid not null,
  batch_id uuid not null,
  unit_id uuid references public.product_units(id) on delete set null,
  unit_name text not null,
  conversion_factor integer not null check (conversion_factor > 0),
  qty integer not null check (qty >= 0),
  base_qty integer not null check (base_qty > 0),
  unit_price numeric(12,2) not null,
  line_gross numeric(12,2) not null,
  vat_exemption_amount numeric(12,2) not null default 0,
  discount_amount numeric(12,2) not null default 0,
  vat_amount numeric(12,2) not null default 0,
  line_total numeric(12,2) not null,
  vat_type text not null check (vat_type in ('vatable','exempt','zero')),
  cost_snapshot numeric(12,2) not null,
  product_name_snapshot text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, sale_id),
  foreign key (sale_id, branch_id) references public.sales (id, branch_id),
  foreign key (branch_id, product_id, batch_id) references public.batches (branch_id, product_id, id)
);

create index if not exists sale_items_sale_idx on public.sale_items (sale_id);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null,
  branch_id uuid not null,
  shift_id uuid not null,
  method text not null check (method in ('cash','card','gcash','maya','bank_transfer')),
  amount numeric(12,2) not null check (amount between 0 and 9999999999.99),
  tendered numeric(12,2),
  reference_no text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (sale_id, branch_id, shift_id) references public.sales(id, branch_id, shift_id),
  check (
    (method = 'cash' and tendered is not null and tendered between amount and 9999999999.99)
    or (method <> 'cash' and tendered is null and coalesce(btrim(reference_no), '') <> '')
  )
);

create index if not exists payments_sale_idx on public.payments (sale_id);
create index if not exists payments_shift_idx on public.payments (shift_id);

create table if not exists public.sale_discounts (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.sales(id),
  sale_item_id uuid,
  type text not null check (type in ('senior','pwd','manual')),
  rate numeric not null,
  amount numeric(12,2) not null,
  id_no text,
  approved_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (sale_item_id, sale_id) references public.sale_items(id, sale_id)
);

create index if not exists sale_discounts_sale_idx on public.sale_discounts (sale_id);

create table if not exists public.refunds (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null,
  branch_id uuid not null,
  shift_id uuid not null,
  refund_no text not null,
  reason text not null check (btrim(reason) <> ''),
  method text not null check (method in ('cash','card','gcash','maya','bank_transfer')),
  amount numeric(12,2) not null check (amount between 0 and 9999999999.99),
  approved_by uuid not null references public.profiles(id),
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (branch_id, refund_no),
  foreign key (sale_id, branch_id) references public.sales(id, branch_id),
  foreign key (shift_id, branch_id) references public.shifts(id, branch_id)
);

create index if not exists refunds_sale_idx on public.refunds (sale_id);
create index if not exists refunds_shift_idx on public.refunds (shift_id);

create table if not exists public.refund_items (
  id uuid primary key default gen_random_uuid(),
  refund_id uuid not null references public.refunds(id),
  sale_item_id uuid not null references public.sale_items(id),
  qty integer not null check (qty >= 0),
  base_qty integer not null check (base_qty > 0),
  amount numeric(12,2) not null check (amount between 0 and 9999999999.99),
  restocked boolean not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (refund_id, sale_item_id)
);

create index if not exists refund_items_sale_item_idx on public.refund_items (sale_item_id);

create table if not exists public.held_carts (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null,
  cashier_id uuid not null references public.profiles(id),
  register_id uuid not null,
  label text,
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (register_id, branch_id) references public.registers(id, branch_id)
);

create index if not exists held_carts_branch_created_idx on public.held_carts(branch_id, created_at desc);

create table if not exists public.pin_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id),
  success boolean not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists pin_attempts_user_created_idx on public.pin_attempts (user_id, created_at desc);

-- Eligibility IDs belong to the discount row only, including when the row is audited.
create or replace function public._audit_sale_discount()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into public.audit_logs (user_id, branch_id, action, table_name, row_id, old_values, new_values)
  select auth.uid(), sale.branch_id, lower(tg_op), tg_table_name, coalesce(new.id, old.id),
    case when tg_op <> 'INSERT' then to_jsonb(old) - 'id_no' end,
    case when tg_op <> 'DELETE' then to_jsonb(new) - 'id_no' end
  from public.sales sale where sale.id = coalesce(new.sale_id, old.sale_id);
  return null;
end $$;
revoke all on function public._audit_sale_discount() from public, anon, authenticated;

do $$
declare
  v_table text;
begin
  foreach v_table in array array['sales','sale_items','payments','sale_discounts','refunds','refund_items','held_carts','pin_attempts'] loop
    execute format('alter table public.%I enable row level security', v_table);
    execute format('revoke all on public.%I from public, anon, authenticated', v_table);
    execute format('drop trigger if exists set_updated_at on public.%I', v_table);
    execute format('create trigger set_updated_at before update on public.%I for each row execute function public.set_updated_at()', v_table);
    execute format('drop trigger if exists audit_changes on public.%I', v_table);
    if v_table = 'sale_discounts' then
      execute 'create trigger audit_changes after insert or update or delete on public.sale_discounts
        for each row execute function public._audit_sale_discount()';
    elsif v_table <> 'held_carts' then
      execute format('create trigger audit_changes after insert or update or delete on public.%I
        for each row execute function public.write_audit_log()', v_table);
    end if;
  end loop;

  foreach v_table in array array['sale_items','payments','sale_discounts','refunds'] loop
    execute format('drop policy if exists sale_child_read on public.%I', v_table);
    execute format('create policy sale_child_read on public.%I for select to authenticated
      using (exists (select 1 from public.sales where sales.id = %I.sale_id))', v_table, v_table);
  end loop;
end $$;

grant select on public.sales, public.sale_items, public.payments, public.sale_discounts,
  public.refunds, public.refund_items, public.held_carts to authenticated;
grant insert (branch_id, register_id, cashier_id, label, payload) on public.held_carts to authenticated;
grant update (label, payload) on public.held_carts to authenticated;
grant delete on public.held_carts to authenticated;

drop policy if exists sales_read on public.sales;
create policy sales_read on public.sales for select to authenticated using (
  (select public.jwt_role()) = 'owner'
  or (branch_id = (select public.jwt_branch()) and (
    (select public.jwt_role()) in ('pharmacist','manager')
    or ((select public.jwt_role()) = 'cashier' and cashier_id = (select auth.uid()))
  ))
);

drop policy if exists refund_items_read on public.refund_items;
create policy refund_items_read on public.refund_items for select to authenticated
  using (exists (select 1 from public.refunds where refunds.id = refund_items.refund_id));

drop policy if exists held_carts_read on public.held_carts;
create policy held_carts_read on public.held_carts for select to authenticated using (
  (select public.jwt_role()) = 'owner'
  or ((select public.jwt_role()) in ('cashier','pharmacist','manager') and branch_id = (select public.jwt_branch()))
);
drop policy if exists held_carts_insert on public.held_carts;
create policy held_carts_insert on public.held_carts for insert to authenticated with check (
  cashier_id = (select auth.uid()) and (
    (select public.jwt_role()) = 'owner'
    or ((select public.jwt_role()) in ('cashier','pharmacist','manager') and branch_id = (select public.jwt_branch()))
  )
);
drop policy if exists held_carts_update on public.held_carts;
create policy held_carts_update on public.held_carts for update to authenticated
  using (
    cashier_id = (select auth.uid()) and (
      (select public.jwt_role()) = 'owner'
      or ((select public.jwt_role()) in ('cashier','pharmacist','manager') and branch_id = (select public.jwt_branch()))
    )
  )
  with check (
    cashier_id = (select auth.uid()) and (
      (select public.jwt_role()) = 'owner'
      or ((select public.jwt_role()) in ('cashier','pharmacist','manager') and branch_id = (select public.jwt_branch()))
    )
  );
drop policy if exists held_carts_delete on public.held_carts;
create policy held_carts_delete on public.held_carts for delete to authenticated using (
  (select public.jwt_role()) = 'owner'
  or ((select public.jwt_role()) in ('cashier','pharmacist','manager') and branch_id = (select public.jwt_branch()))
);

create or replace function public._shift_sales_totals(p_shift_id uuid)
returns jsonb
language sql stable
set search_path = ''
as $$
  with shift_sales as (
    select * from public.sales where shift_id = p_shift_id
  ), totals as (
    select count(*) filter (where status <> 'voided') as sale_count,
      coalesce(sum(subtotal) filter (where status <> 'voided'), 0) as subtotal,
      coalesce(sum(vat_exemption_amount) filter (where status <> 'voided'), 0) as vat_exemption_amount,
      coalesce(sum(discount_total) filter (where status <> 'voided'), 0) as discount_total,
      coalesce(sum(grand_total) filter (where status <> 'voided'), 0) as grand_total,
      coalesce(sum(vatable_sales) filter (where status <> 'voided'), 0) as vatable_sales,
      coalesce(sum(vat_exempt_sales) filter (where status <> 'voided'), 0) as vat_exempt_sales,
      coalesce(sum(zero_rated_sales) filter (where status <> 'voided'), 0) as zero_rated_sales,
      coalesce(sum(vat_amount) filter (where status <> 'voided'), 0) as vat_amount,
      count(*) filter (where status = 'voided') as void_count,
      coalesce(sum(grand_total) filter (where status = 'voided'), 0) as void_amount
    from shift_sales
  ), applied_payments as (
    select payment.method, sum(payment.amount) as amount
    from public.payments payment join shift_sales sale on sale.id = payment.sale_id
    where sale.status <> 'voided'
    group by payment.method
  ), refunds as (
    select count(*) as count, coalesce(sum(amount), 0) as amount,
      coalesce(sum(amount) filter (where method = 'cash'), 0) as cash_amount
    from public.refunds where shift_id = p_shift_id
  )
  select (to_jsonb(totals) - 'void_count' - 'void_amount') || jsonb_build_object(
    'payments', '{"cash":0,"card":0,"gcash":0,"maya":0,"bank_transfer":0}'::jsonb
      || coalesce((select jsonb_object_agg(method, amount) from applied_payments), '{}'::jsonb),
    'voids', jsonb_build_object('count', totals.void_count, 'amount', totals.void_amount),
    'refunds', jsonb_build_object('count', refunds.count, 'amount', refunds.amount),
    'cash_refunds', refunds.cash_amount
  )
  from totals cross join refunds;
$$;

revoke all on function public._shift_sales_totals(uuid) from public, anon, authenticated;

commit;
