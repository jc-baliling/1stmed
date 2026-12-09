begin;

create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  contact_name text,
  phone text,
  email text,
  address text,
  terms text,
  license_no text,
  is_active boolean not null default true,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  po_no text not null,
  supplier_id uuid not null references public.suppliers(id),
  status text not null default 'draft' check (status in ('draft', 'sent', 'partial', 'received', 'cancelled')),
  expected_date date,
  notes text,
  subtotal numeric(12,2) not null default 0 check (subtotal between 0 and 9999999999.99),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (branch_id, po_no),
  unique (id, branch_id, supplier_id)
);

create table if not exists public.purchase_order_items (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null references public.purchase_orders(id) on delete cascade,
  product_id uuid not null references public.products(id),
  ordered_qty integer not null check (ordered_qty > 0),
  received_qty integer not null default 0 check (received_qty >= 0),
  unit_cost numeric(12,2) not null check (unit_cost between 0 and 9999999999.99),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (po_id, product_id)
);

create table if not exists public.goods_receipts (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  receipt_no text not null,
  supplier_id uuid not null references public.suppliers(id),
  purchase_order_id uuid,
  supplier_invoice_no text,
  received_by uuid not null references auth.users(id),
  notes text,
  total_cost numeric(12,2) not null check (total_cost between 0 and 9999999999.99),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (branch_id, receipt_no),
  unique (id, branch_id),
  unique (id, branch_id, supplier_id),
  foreign key (purchase_order_id, branch_id, supplier_id)
    references public.purchase_orders(id, branch_id, supplier_id)
);

create table if not exists public.goods_receipt_items (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid not null,
  branch_id uuid not null,
  product_id uuid not null references public.products(id),
  batch_id uuid not null,
  batch_no text not null check (btrim(batch_no) <> ''),
  expiry_date date not null,
  qty integer not null check (qty > 0),
  unit_cost numeric(12,2) not null check (unit_cost between 0 and 9999999999.99),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (receipt_id, branch_id) references public.goods_receipts(id, branch_id),
  foreign key (branch_id, product_id, batch_id) references public.batches(branch_id, product_id, id)
);

create table if not exists public.supplier_invoices (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  supplier_id uuid not null references public.suppliers(id),
  goods_receipt_id uuid not null unique,
  invoice_no text not null check (btrim(invoice_no) <> ''),
  amount numeric(12,2) not null check (amount between 0 and 9999999999.99),
  due_date date,
  status text not null default 'unpaid' check (status in ('unpaid', 'partial', 'paid')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (goods_receipt_id, branch_id, supplier_id)
    references public.goods_receipts(id, branch_id, supplier_id)
);

create table if not exists public.supplier_payments (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.supplier_invoices(id),
  amount numeric(12,2) not null check (amount > 0 and amount <= 9999999999.99),
  method text not null check (btrim(method) <> ''),
  reference_no text,
  paid_at timestamptz not null default now(),
  recorded_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Preserve historical batch rows even if a pre-existing supplier ID has no directory entry.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conrelid = 'public.batches'::regclass
      and conname = 'batches_supplier_id_fkey'
  ) then
    alter table public.batches add constraint batches_supplier_id_fkey
      foreign key (supplier_id) references public.suppliers(id) not valid;
  end if;
end $$;

create index if not exists purchase_orders_branch_status_idx
  on public.purchase_orders(branch_id, status, created_at desc);
create index if not exists goods_receipts_branch_created_idx
  on public.goods_receipts(branch_id, created_at desc);
create index if not exists goods_receipts_purchase_order_idx
  on public.goods_receipts(purchase_order_id);
create index if not exists goods_receipt_items_receipt_idx
  on public.goods_receipt_items(receipt_id);
create index if not exists supplier_invoices_branch_status_idx
  on public.supplier_invoices(branch_id, status, due_date);
create index if not exists supplier_payments_invoice_idx
  on public.supplier_payments(invoice_id);

do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'suppliers', 'purchase_orders', 'purchase_order_items', 'goods_receipts',
    'goods_receipt_items', 'supplier_invoices', 'supplier_payments'
  ] loop
    execute format('alter table public.%I enable row level security', v_table);
    execute format('revoke all on public.%I from public, anon', v_table);
    execute format('drop trigger if exists set_updated_at on public.%I', v_table);
    execute format('create trigger set_updated_at before update on public.%I
      for each row execute function public.set_updated_at()', v_table);
    execute format('drop trigger if exists audit_changes on public.%I', v_table);
    execute format('create trigger audit_changes after insert or update or delete on public.%I
      for each row execute function public.write_audit_log()', v_table);
  end loop;
end $$;

revoke all on public.suppliers, public.purchase_orders, public.purchase_order_items,
  public.goods_receipts, public.goods_receipt_items, public.supplier_invoices, public.supplier_payments
from authenticated;

commit;
