-- Inventory replaces the two stock projections after its branch-scoped views exist.
create function public.search_products(q text, lim integer default 30)
returns table (
  id uuid, sku text, barcode text, brand_name text, generic_name text,
  strength text, dosage_form text, pack_size text, base_unit text,
  category_id uuid, manufacturer_id uuid, rx_class text, requires_pharmacist boolean,
  is_cold_chain boolean, reorder_level integer, reorder_qty integer,
  cost_price numeric, selling_price numeric, vat_type text, image_path text,
  is_active boolean, deleted_at timestamptz, created_at timestamptz, updated_at timestamptz,
  on_hand bigint, nearest_expiry date
)
language sql stable security invoker
set search_path = ''
as $$
  with query as (select coalesce(btrim(q), '') as term)
  select p.*, 0::bigint, null::date
  from public.products p
  cross join query
  cross join lateral (
    select p.sku = query.term or coalesce(p.barcode = query.term, false) or exists (
      select 1 from public.product_barcodes b
      where b.product_id = p.id and b.barcode = query.term
    ) as exact,
    p.brand_name || ' ' || p.generic_name as product_name
  ) match
  where p.deleted_at is null and p.is_active
    and (
      query.term = '' or match.exact
      or position(lower(query.term) in lower(match.product_name)) > 0
      or match.product_name operator(extensions.%) query.term
    )
  order by match.exact desc,
    extensions.similarity(match.product_name, query.term) desc, p.brand_name, p.sku
  limit greatest(1, least(coalesce(lim, 30), 200));
$$;

create function public.import_products(p_rows jsonb, p_mode text)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  row_data jsonb;
  row_number integer := 0;
  sku_value text;
  lookup_name text;
  category uuid;
  manufacturer uuid;
  imported public.products;
  existing_id uuid;
  created integer := 0;
  updated integer := 0;
  skipped integer := 0;
  failed integer := 0;
  errors jsonb := '[]'::jsonb;
  skips jsonb := '[]'::jsonb;
begin
  if auth.uid() is null or coalesce(public.jwt_role(), '') not in ('manager', 'owner') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_mode is null or p_mode not in ('create_only', 'upsert')
    or jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'invalid_import' using errcode = '22023';
  end if;
  if jsonb_array_length(p_rows) > 500 then
    raise exception 'import_chunk_too_large' using errcode = '22023';
  end if;

  -- Process in SKU order to acquire overlapping import locks consistently.
  for row_data, row_number in
    select value, ordinality from jsonb_array_elements(p_rows) with ordinality
    order by btrim(value ->> 'sku'), ordinality
  loop
    sku_value := nullif(btrim(row_data ->> 'sku'), '');
    begin
      if sku_value is null then
        raise exception 'SKU is required' using errcode = '22023';
      end if;
      if coalesce(row_data ->> 'rx_class', '') not in ('otc', 'rx', 'controlled')
        or coalesce(row_data ->> 'vat_type', '') not in ('vatable', 'exempt', 'zero') then
        raise exception 'Invalid Rx class or VAT type' using errcode = '22023';
      end if;
      perform pg_advisory_xact_lock(hashtextextended('catalog-sku:' || sku_value, 0));
      select p.id into existing_id from public.products p where p.sku = sku_value;
      if found and p_mode = 'create_only' then
        skipped := skipped + 1;
        skips := skips || jsonb_build_array(jsonb_build_object('row', row_number, 'sku', sku_value));
        continue;
      end if;

      category := null;
      manufacturer := null;
      lookup_name := nullif(btrim(row_data ->> 'category'), '');
      if lookup_name is not null then
        insert into public.categories (name, slug)
        values (lookup_name, 'import-' || gen_random_uuid()::text)
        on conflict (lower(name)) do nothing
        returning id into category;
        if category is null then
          select c.id into category from public.categories c where lower(c.name) = lower(lookup_name);
        end if;
      end if;
      lookup_name := nullif(btrim(row_data ->> 'manufacturer'), '');
      if lookup_name is not null then
        insert into public.manufacturers (name) values (lookup_name)
        on conflict (lower(name)) do nothing
        returning id into manufacturer;
        if manufacturer is null then
          select m.id into manufacturer from public.manufacturers m where lower(m.name) = lower(lookup_name);
        end if;
      end if;

      select * into imported from jsonb_populate_record(null::public.products, row_data - array[
        'id', 'cost_price', 'category_id', 'manufacturer_id', 'image_path',
        'is_active', 'deleted_at', 'created_at', 'updated_at'
      ]);
      insert into public.products as p (
        sku, barcode, brand_name, generic_name, strength, dosage_form, pack_size, base_unit,
        category_id, manufacturer_id, rx_class, requires_pharmacist, is_cold_chain, vat_type,
        selling_price, reorder_level, reorder_qty
      ) values (
        sku_value, nullif(btrim(imported.barcode), ''), btrim(imported.brand_name),
        btrim(imported.generic_name), nullif(btrim(imported.strength), ''),
        nullif(btrim(imported.dosage_form), ''), nullif(btrim(imported.pack_size), ''),
        coalesce(nullif(btrim(imported.base_unit), ''), 'pc'), category, manufacturer,
        imported.rx_class, coalesce(imported.requires_pharmacist, false),
        coalesce(imported.is_cold_chain, false), imported.vat_type, imported.selling_price,
        coalesce(imported.reorder_level, 0), coalesce(imported.reorder_qty, 0)
      )
      on conflict (sku) do update set
        barcode = excluded.barcode, brand_name = excluded.brand_name, generic_name = excluded.generic_name,
        strength = excluded.strength, dosage_form = excluded.dosage_form, pack_size = excluded.pack_size,
        base_unit = excluded.base_unit, category_id = excluded.category_id,
        manufacturer_id = excluded.manufacturer_id, rx_class = excluded.rx_class,
        requires_pharmacist = excluded.requires_pharmacist, is_cold_chain = excluded.is_cold_chain,
        vat_type = excluded.vat_type, selling_price = excluded.selling_price,
        reorder_level = excluded.reorder_level, reorder_qty = excluded.reorder_qty
      where p_mode = 'upsert';
      if not found then
        skipped := skipped + 1;
        skips := skips || jsonb_build_array(jsonb_build_object('row', row_number, 'sku', sku_value));
      elsif existing_id is null then
        created := created + 1;
      else
        updated := updated + 1;
      end if;
    exception when data_exception or integrity_constraint_violation then
      failed := failed + 1;
      errors := errors || jsonb_build_array(
        jsonb_build_object('row', row_number, 'sku', sku_value, 'message', sqlerrm));
    end;
  end loop;
  return jsonb_build_object('created', created, 'updated', updated, 'skipped', skipped,
    'failed', failed, 'errors', errors, 'skipped_rows', skips);
end;
$$;

revoke all on function public.search_products(text, integer), public.import_products(jsonb, text)
from public, anon;
grant execute on function public.search_products(text, integer), public.import_products(jsonb, text)
to authenticated;
