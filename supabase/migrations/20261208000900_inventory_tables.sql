create table public.batches (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  product_id uuid not null references public.products(id),
  batch_no text not null check (btrim(batch_no) <> ''),
  expiry_date date not null,
  cost_price numeric(12,2) not null check (cost_price >= 0 and cost_price <> 'NaN'::numeric),
  received_at timestamptz not null default now(),
  supplier_id uuid, -- The purchasing migration adds the supplier foreign key.
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (branch_id, product_id, batch_no),
  unique (branch_id, product_id, id)
);
create index batches_product_idx on public.batches(product_id);
create index batches_expiry_idx on public.batches(expiry_date);
create index batches_supplier_idx on public.batches(supplier_id);

create table public.stock_levels (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null,
  product_id uuid not null,
  batch_id uuid not null,
  quantity integer not null default 0 check (quantity >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (branch_id, product_id, batch_id) references public.batches(branch_id, product_id, id),
  unique (branch_id, batch_id)
);
create index stock_levels_branch_product_idx on public.stock_levels(branch_id, product_id, batch_id);

create table public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null,
  product_id uuid not null,
  batch_id uuid not null,
  type text not null check (type in (
    'purchase', 'sale', 'return', 'adjustment', 'transfer_in', 'transfer_out', 'expiry_writeoff', 'damage'
  )),
  quantity integer not null check (quantity <> 0),
  reference_type text,
  reference_id uuid,
  user_id uuid references auth.users(id),
  notes text,
  created_at timestamptz not null default now(),
  foreign key (branch_id, product_id, batch_id) references public.batches(branch_id, product_id, id)
);
create index stock_movements_branch_product_created_idx on public.stock_movements(branch_id, product_id, created_at desc);
create index stock_movements_batch_idx on public.stock_movements(batch_id);
create index stock_movements_user_idx on public.stock_movements(user_id);

create table public.document_counters (
  branch_id uuid not null references public.branches(id),
  kind text not null,
  last_value bigint not null check (last_value > 0),
  primary key (branch_id, kind)
);

create function public.next_document_no(p_branch uuid, p_kind text, p_prefix text)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  document_value text;
begin
  insert into public.document_counters as counter (branch_id, kind, last_value)
  values (p_branch, p_kind, 1)
  on conflict (branch_id, kind) do update set last_value = counter.last_value + 1
  returning last_value::text into document_value;
  return p_prefix || '-' || lpad(document_value, greatest(6, length(document_value)), '0');
end;
$$;
revoke all on function public.next_document_no(uuid, text, text) from public, anon, authenticated;

create table public.stock_counts (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null references public.branches(id),
  status text not null default 'draft' check (status in ('draft', 'in_progress', 'review', 'approved', 'cancelled')),
  created_by uuid not null references auth.users(id),
  approved_by uuid references auth.users(id),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, branch_id)
);
create index stock_counts_branch_created_idx on public.stock_counts(branch_id, created_at desc);
create index stock_counts_creator_idx on public.stock_counts(created_by);
create index stock_counts_approver_idx on public.stock_counts(approved_by);

create table public.stock_count_items (
  id uuid primary key default gen_random_uuid(),
  stock_count_id uuid not null,
  branch_id uuid not null,
  product_id uuid not null,
  batch_id uuid not null,
  system_qty integer not null check (system_qty >= 0),
  counted_qty integer check (counted_qty >= 0),
  variance integer generated always as (counted_qty - system_qty) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (stock_count_id, branch_id) references public.stock_counts(id, branch_id) on delete cascade,
  foreign key (branch_id, product_id, batch_id) references public.batches(branch_id, product_id, id),
  unique (stock_count_id, batch_id)
);
create index stock_count_items_batch_idx on public.stock_count_items(batch_id);

create table public.stock_transfers (
  id uuid primary key default gen_random_uuid(),
  from_branch_id uuid not null references public.branches(id),
  to_branch_id uuid not null references public.branches(id),
  status text not null default 'completed' check (status in ('completed', 'cancelled')),
  created_by uuid not null references auth.users(id),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, from_branch_id),
  check (from_branch_id <> to_branch_id)
);
create index stock_transfers_source_idx on public.stock_transfers(from_branch_id, created_at desc);
create index stock_transfers_destination_idx on public.stock_transfers(to_branch_id, created_at desc);
create index stock_transfers_creator_idx on public.stock_transfers(created_by);

create table public.stock_transfer_items (
  id uuid primary key default gen_random_uuid(),
  transfer_id uuid not null,
  from_branch_id uuid not null,
  product_id uuid not null,
  batch_id uuid not null,
  quantity integer not null check (quantity > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (transfer_id, from_branch_id) references public.stock_transfers(id, from_branch_id),
  foreign key (from_branch_id, product_id, batch_id) references public.batches(branch_id, product_id, id),
  unique (transfer_id, batch_id)
);
create index stock_transfer_items_batch_idx on public.stock_transfer_items(batch_id);

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'batches', 'stock_levels', 'stock_movements', 'document_counters',
    'stock_counts', 'stock_count_items', 'stock_transfers', 'stock_transfer_items'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on public.%I from public, anon, authenticated', table_name);
  end loop;

  foreach table_name in array array[
    'batches', 'stock_counts', 'stock_count_items', 'stock_transfers', 'stock_transfer_items'
  ] loop
    execute format('create trigger set_updated_at before update on public.%I
      for each row execute function public.set_updated_at()', table_name);
  end loop;
end;
$$;
