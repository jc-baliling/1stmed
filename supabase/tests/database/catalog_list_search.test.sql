begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(4);

-- The dashboard can display only the final ROLLBACK result for this script.
-- Raise a SQL error immediately so failed assertions are visible there too.
create function pg_temp.require_catalog_assertion(result text)
returns text language plpgsql as $$
begin
  if result like 'not ok %' then
    raise exception '%', result;
  end if;
  return result;
end;
$$;

select set_config('test.catalog_prefix', 'TAP-' || gen_random_uuid()::text, true);
insert into public.products (sku, brand_name, generic_name, rx_class, vat_type, selling_price, is_active)
select current_setting('test.catalog_prefix') || '-' || suffix,
  current_setting('test.catalog_prefix'), 'Test generic', rx_class, 'vatable', 20, is_active
from (values ('A', 'rx', true), ('B', 'otc', false)) as fixture(suffix, rx_class, is_active);

select set_config('request.jwt.claims', jsonb_build_object(
  'sub', gen_random_uuid(), 'role', 'authenticated', 'app_role', 'cashier'
)::text, true);
set local role authenticated;

select pg_temp.require_catalog_assertion(is((select sku from public.search_products(
  current_setting('test.catalog_prefix') || '-B', 1, 0, null, null, 'all'
)), current_setting('test.catalog_prefix') || '-B', 'exact SKU ranks ahead of name matches'));

select pg_temp.require_catalog_assertion(is((select sku from public.search_products(
  current_setting('test.catalog_prefix'), 1, 0, null, null, 'inactive'
)), current_setting('test.catalog_prefix') || '-B', 'inactive filter runs before the limit'));

select pg_temp.require_catalog_assertion(is((select sku from public.search_products(
  current_setting('test.catalog_prefix'), 1, 0, null, 'rx', 'all'
)), current_setting('test.catalog_prefix') || '-A', 'Rx filter runs before the limit'));

select pg_temp.require_catalog_assertion(is((select sku from public.search_products(
  current_setting('test.catalog_prefix'), 1, 1, null, null, 'all'
)), current_setting('test.catalog_prefix') || '-B', 'offset advances through the filtered results'));

select * from finish();
rollback;
