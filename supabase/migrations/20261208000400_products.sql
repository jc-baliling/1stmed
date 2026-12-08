create extension if not exists pg_trgm with schema extensions;

create table public.products (
  id uuid primary key default gen_random_uuid(),
  sku text not null unique check (btrim(sku) <> ''),
  barcode text unique check (btrim(barcode) <> ''),
  brand_name text not null check (btrim(brand_name) <> ''),
  generic_name text not null check (btrim(generic_name) <> ''),
  strength text,
  dosage_form text,
  pack_size text,
  base_unit text not null default 'pc' check (btrim(base_unit) <> ''),
  category_id uuid references public.categories(id),
  manufacturer_id uuid references public.manufacturers(id),
  rx_class text not null check (rx_class in ('otc', 'rx', 'controlled')),
  requires_pharmacist boolean not null default false,
  is_cold_chain boolean not null default false,
  reorder_level integer not null default 0 check (reorder_level >= 0),
  reorder_qty integer not null default 0 check (reorder_qty >= 0),
  cost_price numeric(12,2) not null default 0 check (cost_price >= 0 and cost_price <> 'NaN'::numeric),
  selling_price numeric(12,2) not null check (selling_price >= 0 and selling_price <> 'NaN'::numeric),
  vat_type text not null check (vat_type in ('vatable', 'exempt', 'zero')),
  image_path text,
  is_active boolean not null default true,
  deleted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index products_search_trgm on public.products using gin
  ((brand_name || ' ' || generic_name) extensions.gin_trgm_ops);
create index products_category_idx on public.products(category_id);
create index products_manufacturer_idx on public.products(manufacturer_id);
create index products_rx_class_idx on public.products(rx_class);

create table public.product_ingredients (
  product_id uuid not null references public.products(id) on delete cascade,
  active_ingredient_id uuid not null references public.active_ingredients(id),
  amount text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (product_id, active_ingredient_id)
);
create index product_ingredients_ingredient_idx on public.product_ingredients(active_ingredient_id);

create table public.product_barcodes (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  barcode text not null unique check (btrim(barcode) <> ''),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index product_barcodes_product_idx on public.product_barcodes(product_id);

create table public.product_units (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  unit_name text not null check (btrim(unit_name) <> ''),
  conversion_factor integer not null check (conversion_factor > 0),
  price numeric(12,2) check (price >= 0 and price <> 'NaN'::numeric),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (product_id, unit_name)
);

create table public.product_relations (
  product_id uuid not null references public.products(id) on delete cascade,
  related_id uuid not null references public.products(id) on delete cascade,
  type text not null check (type in ('substitute', 'complementary', 'upsell')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (product_id, related_id, type),
  check (product_id <> related_id)
);
create index product_relations_related_idx on public.product_relations(related_id);

do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'products', 'product_ingredients', 'product_barcodes', 'product_units', 'product_relations'
  ] loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on public.%I from anon, authenticated', table_name);
    execute format('create trigger set_updated_at before update on public.%I
      for each row execute function public.set_updated_at()', table_name);
  end loop;
end;
$$;

create trigger products_audit
after insert or update or delete on public.products
for each row execute function public.write_audit_log();

create function public.check_catalog_barcode()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.barcode is null then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('catalog-barcode:' || new.barcode, 0));
  if (tg_table_name = 'products' and exists (
    select 1 from public.product_barcodes b where b.barcode = new.barcode
  )) or (tg_table_name = 'product_barcodes' and exists (
    select 1 from public.products p where p.barcode = new.barcode
  )) then
    raise exception 'barcode_already_assigned' using errcode = '23505';
  end if;
  return new;
end;
$$;

revoke all on function public.check_catalog_barcode() from public, anon, authenticated;

create trigger products_barcode_check
before insert or update of barcode on public.products
for each row execute function public.check_catalog_barcode();

create trigger product_barcodes_check
before insert or update of barcode on public.product_barcodes
for each row execute function public.check_catalog_barcode();
