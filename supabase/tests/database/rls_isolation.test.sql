begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(27);

select ok((select relrowsecurity from pg_class where oid = ('public.' || name)::regclass), name || ' has RLS')
from unnest(array[
  'batches', 'stock_levels', 'stock_movements', 'document_counters', 'stock_counts',
  'stock_count_items', 'stock_transfers', 'stock_transfer_items'
]) as tables(name);

select set_config('test.branch_a', gen_random_uuid()::text, true);
select set_config('test.branch_b', gen_random_uuid()::text, true);
select set_config('test.inventory_product', gen_random_uuid()::text, true);
insert into public.branches (id, code, name)
select value::uuid, value, 'Test branch'
from unnest(array[current_setting('test.branch_a'), current_setting('test.branch_b')]) as fixture(value);
insert into public.products (id, sku, brand_name, generic_name, rx_class, vat_type, selling_price, reorder_level)
values (current_setting('test.inventory_product')::uuid, current_setting('test.inventory_product'),
  'Test brand', 'Test generic', 'otc', 'vatable', 10, 5);
insert into public.batches (id, branch_id, product_id, batch_no, expiry_date, cost_price)
select id, id, current_setting('test.inventory_product')::uuid, 'TEST', current_date + 20, 4
from public.branches where id in (current_setting('test.branch_a')::uuid, current_setting('test.branch_b')::uuid);
insert into public.stock_movements (branch_id, batch_id, product_id, quantity, type)
select branch_id, id, product_id, 1, 'purchase'
from public.batches where product_id = current_setting('test.inventory_product')::uuid;

select set_config('request.jwt.claims', jsonb_build_object('sub', gen_random_uuid(),
  'role', 'authenticated', 'app_role', 'cashier', 'branch_id', current_setting('test.branch_a'))::text, true);
set local role authenticated;

select is((select count(*) from public.batches where product_id = current_setting('test.inventory_product')::uuid),
  1::bigint, 'cashier sees exactly one branch batch');
select is((select count(*) from public.stock_levels where branch_id = current_setting('test.branch_b')::uuid),
  0::bigint, 'cashier cannot see another branch stock level');
select is((select count(*) from public.stock_movements where branch_id = current_setting('test.branch_b')::uuid),
  0::bigint, 'cashier cannot see another branch movement');
select is((select count(*) from public.v_stock_overview where branch_id = current_setting('test.branch_b')::uuid),
  0::bigint, 'overview honors branch scope');
select is((select count(*) from public.v_expiry_board where branch_id = current_setting('test.branch_b')::uuid),
  0::bigint, 'expiry board honors branch scope');
select is((select count(*) from public.v_low_stock where branch_id = current_setting('test.branch_b')::uuid),
  0::bigint, 'low stock view honors branch scope');
select is((select on_hand from public.v_stock_overview
  where product_id = current_setting('test.inventory_product')::uuid), 1::bigint, 'overview totals own branch stock');
select is((select stock_value_at_cost from public.v_stock_overview
  where product_id = current_setting('test.inventory_product')::uuid), 4::numeric, 'overview values stock at batch cost');
select is((select bucket from public.v_expiry_board
  where product_id = current_setting('test.inventory_product')::uuid), 'd30', 'expiry board categorizes positive stock');
select is((select suggested_reorder from public.v_low_stock
  where product_id = current_setting('test.inventory_product')::uuid), 9::bigint, 'suggested reorder uses current stock');

select ok(not has_table_privilege('authenticated', 'public.batches', 'insert'), 'batches are RPC-write only');
select ok(not has_table_privilege('authenticated', 'public.stock_levels', 'update'), 'stock levels are trigger-write only');
select ok(not has_table_privilege('authenticated', 'public.stock_movements', 'insert'), 'ledger is RPC-write only');
select ok(not has_table_privilege('authenticated', 'public.stock_counts', 'insert'), 'counts are RPC-write only');
select ok(not has_table_privilege('authenticated', 'public.stock_count_items', 'update'), 'count items are RPC-write only');
select ok(not has_table_privilege('authenticated', 'public.stock_transfers', 'insert'), 'transfers are RPC-write only');
select ok(not has_table_privilege('authenticated', 'public.stock_transfer_items', 'insert'), 'transfer items are RPC-write only');
select ok(not has_table_privilege('authenticated', 'public.document_counters', 'select'), 'internal counters are private');

select set_config('request.jwt.claims', jsonb_build_object('sub', gen_random_uuid(),
  'role', 'authenticated', 'app_role', 'owner', 'branch_id', null)::text, true);
select is((select count(*) from public.v_stock_overview
  where product_id = current_setting('test.inventory_product')::uuid
    and branch_id in (current_setting('test.branch_a')::uuid, current_setting('test.branch_b')::uuid)),
  2::bigint, 'owner can view both branches');

select * from finish(true);
rollback;
