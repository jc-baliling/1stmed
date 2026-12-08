begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(6);

select set_config('test.inventory_branch_a', gen_random_uuid()::text, true);
select set_config('test.inventory_branch_b', gen_random_uuid()::text, true);
insert into public.branches (id, code, name)
select id::uuid, id, 'Inventory report branch'
from unnest(array[current_setting('test.inventory_branch_a'), current_setting('test.inventory_branch_b')]) fixture(id);
insert into public.products (id, sku, brand_name, generic_name, rx_class, vat_type, selling_price)
values (current_setting('test.inventory_branch_a')::uuid, current_setting('test.inventory_branch_a'),
  'Report brand', 'Report generic', 'otc', 'vatable', 40);
insert into public.batches (id, branch_id, product_id, batch_no, expiry_date, cost_price)
select id, id, current_setting('test.inventory_branch_a')::uuid, 'REPORT', current_date + 10, 20
from public.branches where id in (
  current_setting('test.inventory_branch_a')::uuid, current_setting('test.inventory_branch_b')::uuid);
insert into public.stock_movements (branch_id, product_id, batch_id, type, quantity)
select branch_id, product_id, id, 'purchase', 3 from public.batches
where product_id = current_setting('test.inventory_branch_a')::uuid;

select set_config('request.jwt.claims', jsonb_build_object(
  'sub', gen_random_uuid(), 'role', 'authenticated', 'app_role', 'cashier',
  'branch_id', current_setting('test.inventory_branch_a'))::text, true);
set local role authenticated;

select is((select quantity from public.v_inventory_batches where id = current_setting('test.inventory_branch_a')::uuid),
  3, 'batch report includes the current stock level');
select is((select count(*) from public.v_inventory_batches
  where branch_id = current_setting('test.inventory_branch_b')::uuid), 0::bigint,
  'batch report hides other branch data');
select is((select count(*) from public.v_inventory_movements
  where branch_id = current_setting('test.inventory_branch_b')::uuid), 0::bigint,
  'movement report hides other branch data');
select is((select stock_value from public.get_inventory_summary(current_setting('test.inventory_branch_a')::uuid)),
  60::numeric, 'summary uses branch stock at cost');
select is((select expiring_count from public.get_inventory_summary(current_setting('test.inventory_branch_a')::uuid)),
  1::bigint, 'summary counts in-stock lots expiring within 90 days');
select is((select sku_count from public.get_inventory_summary(current_setting('test.inventory_branch_b')::uuid)),
  0::bigint, 'summary cannot disclose another branch');

select * from finish(true);
rollback;
