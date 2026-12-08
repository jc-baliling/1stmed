begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(25);

select ok((select relrowsecurity from pg_class where oid = ('public.' || name)::regclass), name || ' has RLS')
from unnest(array[
  'categories', 'manufacturers', 'active_ingredients', 'products',
  'product_ingredients', 'product_barcodes', 'product_units', 'product_relations'
]) as tables(name);

select set_config('test.catalog_sku', 'TAP-' || gen_random_uuid()::text, true);
select set_config('test.catalog_barcode', gen_random_uuid()::text, true);
insert into public.products (sku, barcode, brand_name, generic_name, rx_class, vat_type, selling_price)
values (current_setting('test.catalog_sku'), current_setting('test.catalog_barcode'),
  'Test brand', 'Test generic', 'otc', 'vatable', 20);

select set_config('request.jwt.claims', jsonb_build_object(
  'sub', gen_random_uuid(), 'role', 'authenticated', 'app_role', 'cashier'
)::text, true);
set local role authenticated;

select is((select count(*) from public.products where sku = current_setting('test.catalog_sku')),
  1::bigint, 'cashier can read products');
select throws_ok($sql$
  insert into public.products (sku, brand_name, generic_name, rx_class, vat_type, selling_price)
  values (current_setting('test.catalog_sku') || '-new', 'New', 'Generic', 'otc', 'vatable', 12)
$sql$, '42501', null, 'cashier cannot create a product');
with changed as (
  update public.products set selling_price = 1 where sku = current_setting('test.catalog_sku') returning id
)
select is((select count(*) from changed), 0::bigint, 'cashier cannot update a product');
select throws_ok($sql$select public.import_products('[]', 'upsert')$sql$,
  '42501', 'forbidden', 'cashier cannot import products');
select is((select sku from public.search_products(current_setting('test.catalog_barcode'), 1)),
  current_setting('test.catalog_sku'), 'exact primary barcode search works');

reset role;
select set_config('test.catalog_manager', gen_random_uuid()::text, true);
insert into auth.users (id) values (current_setting('test.catalog_manager')::uuid);
select set_config('request.jwt.claims', jsonb_build_object(
  'sub', current_setting('test.catalog_manager'), 'role', 'authenticated', 'app_role', 'manager'
)::text, true);
set local role authenticated;

select lives_ok($sql$
  insert into public.products (sku, brand_name, generic_name, rx_class, vat_type, selling_price)
  values (current_setting('test.catalog_sku') || '-new', 'New', 'Generic', 'otc', 'vatable', 12)
$sql$, 'manager can create a product');
select lives_ok($sql$
  update public.products set selling_price = 21 where sku = current_setting('test.catalog_sku')
$sql$, 'manager can update selling price');
select is((select count(*) from public.audit_logs
  where table_name = 'products' and action = 'update'
    and new_values ->> 'sku' = current_setting('test.catalog_sku')),
  1::bigint, 'manager can read audited product updates');
select throws_ok($sql$
  update public.products set cost_price = 5 where sku = current_setting('test.catalog_sku')
$sql$, '42501', null, 'manager cannot directly update cost price');
select throws_ok($sql$
  insert into public.products (sku, brand_name, generic_name, rx_class, vat_type, selling_price, cost_price)
  values (current_setting('test.catalog_sku') || '-cost', 'New', 'Generic', 'otc', 'vatable', 12, 5)
$sql$, '42501', null, 'manager cannot set cost price on insert');
select throws_ok($sql$
  delete from public.products where sku = current_setting('test.catalog_sku')
$sql$, '42501', null, 'manager cannot hard delete products');
select throws_ok($sql$
  update public.products set barcode = current_setting('test.catalog_barcode')
  where sku = current_setting('test.catalog_sku') || '-new'
$sql$, '23505', null, 'duplicate primary barcode is rejected');
select throws_ok($sql$
  insert into public.product_barcodes (product_id, barcode)
  select id, current_setting('test.catalog_barcode') from public.products
  where sku = current_setting('test.catalog_sku') || '-new'
$sql$, '23505', null, 'alternate barcode cannot duplicate a primary barcode');

select is((public.import_products(jsonb_build_array(jsonb_build_object(
  'sku', current_setting('test.catalog_sku'), 'brand_name', 'Updated', 'generic_name', 'Generic',
  'rx_class', 'otc', 'vat_type', 'vatable', 'selling_price', 25, 'cost_price', 999
)), 'upsert') ->> 'updated')::integer, 1, 'manager can upsert through import');
select is((select cost_price from public.products where sku = current_setting('test.catalog_sku')),
  0::numeric, 'import leaves cost price unchanged');
select is((public.import_products(jsonb_build_array(jsonb_build_object(
  'sku', current_setting('test.catalog_sku'), 'rx_class', 'unknown', 'vat_type', 'vatable'
)), 'upsert') ->> 'failed')::integer, 1, 'import reports invalid classes');
select is((select count(*) from public.search_products(current_setting('test.catalog_sku'))
  where sku = current_setting('test.catalog_sku')), 1::bigint, 'SKU search finds the updated product');

select * from finish();
rollback;
