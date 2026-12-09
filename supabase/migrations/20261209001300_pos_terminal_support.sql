begin;

create table if not exists public.pos_catalog_changes (
  product_id uuid primary key,
  changed_at timestamptz not null
);
alter table public.pos_catalog_changes enable row level security;
revoke all on public.pos_catalog_changes from public, anon, authenticated;
create index if not exists pos_catalog_changes_at_idx on public.pos_catalog_changes(changed_at);

create or replace function public._note_pos_catalog_change()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_products uuid[];
begin
  if tg_table_name = 'products' then
    v_products := array[old.id];
  elsif tg_op = 'INSERT' then
    v_products := array[new.product_id];
  elsif tg_op = 'DELETE' then
    v_products := array[old.product_id];
  else
    v_products := array[old.product_id, new.product_id];
  end if;
  insert into public.pos_catalog_changes(product_id, changed_at)
  select distinct id, statement_timestamp() from unnest(v_products) as product(id) order by id
  on conflict (product_id) do update set changed_at = greatest(pos_catalog_changes.changed_at, excluded.changed_at);
  return null;
end $$;
revoke all on function public._note_pos_catalog_change() from public, anon, authenticated;

drop trigger if exists pos_catalog_change on public.product_barcodes;
create trigger pos_catalog_change after insert or update or delete on public.product_barcodes
for each row execute function public._note_pos_catalog_change();
drop trigger if exists pos_catalog_change on public.product_units;
create trigger pos_catalog_change after insert or update or delete on public.product_units
for each row execute function public._note_pos_catalog_change();
drop trigger if exists pos_catalog_change on public.products;
create trigger pos_catalog_change after delete on public.products
for each row execute function public._note_pos_catalog_change();

create or replace function public._pos_terminal_branch()
returns uuid
language plpgsql stable
set search_path = ''
as $$
declare
  v_role text := coalesce(public.jwt_role(), '');
  v_branch uuid;
begin
  if auth.uid() is null or v_role not in ('cashier','pharmacist','manager','owner') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_role = 'owner' then
    select branch_id into v_branch from public.shifts where cashier_id = auth.uid() and status = 'open';
  else
    v_branch := public.jwt_branch();
  end if;
  if not exists (select 1 from public.branches where id = v_branch and is_active) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return v_branch;
end $$;

create or replace function public.stock_on_hand(p_since timestamptz default null)
returns table(product_id uuid, on_hand integer, nearest_expiry date)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_branch uuid := public._pos_terminal_branch();
  v_today date;
  v_previous_day date;
begin
  select (now() at time zone branch.timezone)::date, (p_since at time zone branch.timezone)::date
  into v_today, v_previous_day from public.branches branch where branch.id = v_branch;
  return query
  select product.id,
    coalesce(sum(level.quantity) filter (where batch.expiry_date >= v_today and level.quantity > 0), 0)::integer,
    min(batch.expiry_date) filter (where batch.expiry_date >= v_today and level.quantity > 0)
  from public.products product
  left join public.batches batch on batch.product_id = product.id and batch.branch_id = v_branch
  left join public.stock_levels level on level.batch_id = batch.id and level.branch_id = v_branch
  where product.is_active and product.deleted_at is null
  group by product.id
  having p_since is null or product.updated_at >= p_since
    or bool_or(level.updated_at >= p_since or (batch.expiry_date >= v_previous_day and batch.expiry_date < v_today));
end $$;

create or replace function public.catalog_snapshot(p_since timestamptz default null)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_branch uuid := public._pos_terminal_branch();
  v_products jsonb;
begin
  with changes as (
    select product.id, greatest(product.updated_at, category.updated_at, changed.changed_at) as updated_at
    from public.products product
    left join public.categories category on category.id = product.category_id
    left join public.pos_catalog_changes changed on changed.product_id = product.id
    where (p_since is null and product.is_active and product.deleted_at is null)
      or (p_since is not null and greatest(product.updated_at, category.updated_at, changed.changed_at) >= p_since)
    union all
    select changed.product_id, changed.changed_at from public.pos_catalog_changes changed
    where p_since is not null and changed.changed_at >= p_since
      and not exists (select 1 from public.products product where product.id = changed.product_id)
  ), stock as (
    select * from public.stock_on_hand()
  )
  select coalesce(jsonb_agg(case when product.id is null or not product.is_active or product.deleted_at is not null
    then jsonb_build_object('id', changes.id, 'updated_at', changes.updated_at, 'deleted', true)
    else jsonb_build_object(
      'id', product.id, 'sku', product.sku, 'barcode', product.barcode,
      'barcodes', coalesce((select jsonb_agg(barcode.barcode order by barcode.barcode)
        from public.product_barcodes barcode where barcode.product_id = product.id), '[]'),
      'brand_name', product.brand_name, 'generic_name', product.generic_name, 'strength', product.strength,
      'dosage_form', product.dosage_form, 'category_name', category.name, 'selling_price', product.selling_price,
      'base_unit', product.base_unit, 'units', coalesce((select jsonb_agg(jsonb_build_object(
        'id', unit.id, 'unit_name', unit.unit_name, 'conversion_factor', unit.conversion_factor, 'price', unit.price
      ) order by unit.unit_name) from public.product_units unit where unit.product_id = product.id), '[]'),
      'vat_type', product.vat_type, 'rx_class', product.rx_class,
      'requires_pharmacist', product.requires_pharmacist, 'senior_pwd_eligible', product.senior_pwd_eligible,
      'reorder_level', product.reorder_level, 'on_hand', coalesce(stock.on_hand, 0),
      'nearest_expiry', stock.nearest_expiry, 'updated_at', changes.updated_at, 'deleted', false
    ) end order by changes.id), '[]') into v_products
  from changes
  left join public.products product on product.id = changes.id
  left join public.categories category on category.id = product.category_id
  left join stock on stock.product_id = changes.id;
  return jsonb_build_object('branch_id', v_branch, 'as_of', statement_timestamp(), 'products', v_products);
end $$;

create or replace function public.get_receipt(p_sale_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_sale public.sales := public._reversal_sale(p_sale_id);
  v_receipt jsonb;
begin
  select public._checkout_result(v_sale, false) || jsonb_build_object(
    'status', v_sale.status, 'completed_at', v_sale.completed_at, 'amount_paid', v_sale.amount_paid,
    'branch', jsonb_build_object(
      'name', branch.name, 'address', branch.address, 'phone', branch.phone,
      'tax_id', branch.tax_id, 'license_no', branch.license_no, 'timezone', branch.timezone
    ),
    'register', jsonb_build_object('name', register.name, 'config', register.config),
    'cashier_name', cashier.full_name,
    'header_lines', public.get_setting('receipt_header_lines', branch.id, '[]'),
    'footer', public.get_setting('receipt_footer', branch.id, '"Thank you!"'),
    'legal_text', public.get_setting('receipt_legal_text', branch.id, '""'),
    'lines', coalesce((select jsonb_agg(to_jsonb(item) order by item.created_at, item.id)
      from public.sale_items item where item.sale_id = v_sale.id), '[]'),
    'discounts', coalesce((select jsonb_agg(to_jsonb(discount) - 'id_no' order by discount.created_at, discount.id)
      from public.sale_discounts discount where discount.sale_id = v_sale.id), '[]'),
    'payments', coalesce((select jsonb_agg(to_jsonb(payment) order by payment.created_at, payment.id)
      from public.payments payment where payment.sale_id = v_sale.id), '[]'),
    'refunds', coalesce((select jsonb_agg(to_jsonb(refund) || jsonb_build_object('items', coalesce((
      select jsonb_agg(to_jsonb(item) order by item.id) from public.refund_items item where item.refund_id = refund.id
    ), '[]')) order by refund.created_at, refund.id)
      from public.refunds refund where refund.sale_id = v_sale.id), '[]')
  ) into v_receipt
  from public.branches branch
  join public.registers register on register.id = v_sale.register_id and register.branch_id = branch.id
  join public.profiles cashier on cashier.id = v_sale.cashier_id
  where branch.id = v_sale.branch_id;
  return v_receipt;
end $$;

create or replace function public.hold_cart(p_register_id uuid, p_label text, p_payload jsonb)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_branch uuid := public._pos_terminal_branch();
  v_items jsonb;
  v_id uuid;
begin
  perform 1 from public.shifts
  where branch_id = v_branch and register_id = p_register_id and cashier_id = auth.uid() and status = 'open'
  for update;
  if not found then raise exception 'shift_required'; end if;
  if jsonb_typeof(p_payload -> 'items') is distinct from 'array' or p_payload -> 'items' = '[]'::jsonb then
    raise exception 'invalid_cart' using errcode = '22023';
  end if;
  select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'product_id', item.product_id, 'unit_id', item.unit_id, 'qty', item.qty, 'batch_id', item.batch_id,
    'manual_discount', case when item.manual_discount is not null then jsonb_build_object(
      'type', item.manual_discount ->> 'type', 'value', (item.manual_discount ->> 'value')::numeric
    ) end
  )) order by entry.position) into v_items
  from jsonb_array_elements(p_payload -> 'items') with ordinality as entry(value, position)
  cross join lateral jsonb_to_record(entry.value) as item(product_id uuid, unit_id uuid, qty integer, batch_id uuid, manual_discount jsonb);
  insert into public.held_carts(branch_id, cashier_id, register_id, label, payload)
  values (v_branch, auth.uid(), p_register_id, nullif(btrim(p_label), ''), jsonb_strip_nulls(jsonb_build_object(
    'items', v_items, 'notes', p_payload ->> 'notes'
  ))) returning id into v_id;
  return v_id;
end $$;

create or replace function public.resume_cart(p_cart_id uuid)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_branch uuid := public._pos_terminal_branch();
  v_payload jsonb;
begin
  delete from public.held_carts where id = p_cart_id and branch_id = v_branch returning payload into v_payload;
  if not found then raise exception 'held_cart_unavailable'; end if;
  return v_payload;
end $$;

revoke all on function public._pos_terminal_branch(), public.stock_on_hand(timestamptz),
  public.catalog_snapshot(timestamptz), public.get_receipt(uuid),
  public.hold_cart(uuid, text, jsonb), public.resume_cart(uuid) from public, anon, authenticated;
grant execute on function public.stock_on_hand(timestamptz), public.catalog_snapshot(timestamptz),
  public.get_receipt(uuid), public.hold_cart(uuid, text, jsonb), public.resume_cart(uuid) to authenticated;

commit;
