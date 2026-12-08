begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(17);

select set_config('test.branch_a', gen_random_uuid()::text, true);
select set_config('test.branch_b', gen_random_uuid()::text, true);
select set_config('test.inventory_user', gen_random_uuid()::text, true);
insert into auth.users (id) values (current_setting('test.inventory_user')::uuid);
insert into public.branches (id, code, name)
select id::uuid, id, 'Test branch'
from unnest(array[current_setting('test.branch_a'), current_setting('test.branch_b')]) fixture(id);
insert into public.products (id, sku, brand_name, generic_name, rx_class, vat_type, selling_price)
values (current_setting('test.branch_a')::uuid, current_setting('test.branch_a'),
  'Test brand', 'Test generic', 'otc', 'vatable', 50);
insert into public.batches (id, branch_id, product_id, batch_no, expiry_date, cost_price)
values (current_setting('test.branch_a')::uuid, current_setting('test.branch_a')::uuid,
  current_setting('test.branch_a')::uuid, 'TEST', current_date + 120, 12);
insert into public.stock_movements (branch_id, product_id, batch_id, type, quantity)
select branch_id, product_id, id, 'purchase', 10 from public.batches
where id = current_setting('test.branch_a')::uuid;

select set_config('request.jwt.claims', jsonb_build_object(
  'sub', current_setting('test.inventory_user'), 'role', 'authenticated',
  'app_role', 'inventory_clerk', 'branch_id', current_setting('test.branch_a'))::text, true);
set local role authenticated;
select set_config('test.count_id', public.create_stock_count(
  current_setting('test.branch_b')::uuid, '{"kind":"all"}')::text, true);
select is((select branch_id from public.stock_counts where id = current_setting('test.count_id')::uuid),
  current_setting('test.branch_a')::uuid, 'staff count uses JWT branch');
select is((select system_qty from public.stock_count_items
  where stock_count_id = current_setting('test.count_id')::uuid), 10, 'count snapshots system quantity');
select public.save_count_items(current_setting('test.count_id')::uuid,
  jsonb_build_array(jsonb_build_object('batch_id', current_setting('test.branch_a'), 'counted_qty', 8)));
select is((select variance from public.stock_count_items
  where stock_count_id = current_setting('test.count_id')::uuid), -2, 'variance compares count to snapshot');
select is((select status from public.stock_counts where id = current_setting('test.count_id')::uuid),
  'review', 'a complete count is ready for review');
select throws_ok($sql$
  select public.approve_stock_count(current_setting('test.count_id')::uuid)
$sql$, '42501', 'forbidden', 'clerk cannot approve a count');

select set_config('request.jwt.claims', jsonb_build_object(
  'sub', current_setting('test.inventory_user'), 'role', 'authenticated',
  'app_role', 'manager', 'branch_id', current_setting('test.branch_a'))::text, true);
select lives_ok($sql$
  select public.approve_stock_count(current_setting('test.count_id')::uuid)
$sql$, 'manager can approve a count');
select is((select quantity from public.stock_levels where batch_id = current_setting('test.branch_a')::uuid),
  8, 'approval reconciles stock to the count');
select is((select quantity from public.stock_movements where reference_id = current_setting('test.count_id')::uuid
  and reference_type = 'stock_count'), -2, 'approval records the variance in the ledger');

select set_config('test.count_id', public.create_stock_count(null, '{"kind":"all"}')::text, true);
select public.save_count_items(current_setting('test.count_id')::uuid,
  jsonb_build_array(jsonb_build_object('batch_id', current_setting('test.branch_a'), 'counted_qty', 6)));
select public.adjust_stock(current_setting('test.branch_a')::uuid, -1, 'adjustment', 'Changed after count');
select throws_ok($sql$
  select public.approve_stock_count(current_setting('test.count_id')::uuid)
$sql$, 'P0001', 'stale_count', 'approval refuses a stale snapshot');
select throws_ok($sql$
  select public.approve_stock_count(current_setting('test.count_id')::uuid, true, null)
$sql$, '22023', 'reason_required', 'force approval requires a reason');
select lives_ok($sql$
  select public.approve_stock_count(current_setting('test.count_id')::uuid, true, 'Recount confirmed')
$sql$, 'force approval can reconcile to a confirmed physical count');

select throws_ok($sql$
  select public.transfer_stock(current_setting('test.branch_b')::uuid,
    jsonb_build_array(jsonb_build_object('batch_id', current_setting('test.branch_a'), 'quantity', 7)), 'Too many')
$sql$, 'P0001', 'insufficient_stock', 'transfer rejects insufficient stock');
select is((select count(*) from public.stock_transfers where from_branch_id = current_setting('test.branch_a')::uuid),
  0::bigint, 'the rejected transfer has no header');
select set_config('test.transfer_id', public.transfer_stock(current_setting('test.branch_b')::uuid,
  jsonb_build_array(jsonb_build_object('batch_id', current_setting('test.branch_a'), 'quantity', 2)), 'Test move')::text, true);
select is((select quantity from public.stock_levels where batch_id = current_setting('test.branch_a')::uuid),
  4, 'transfer deducts the source stock');

select set_config('request.jwt.claims', jsonb_build_object(
  'sub', current_setting('test.inventory_user'), 'role', 'authenticated', 'app_role', 'owner')::text, true);
select is((select quantity from public.stock_levels where branch_id = current_setting('test.branch_b')::uuid
  and product_id = current_setting('test.branch_a')::uuid), 2, 'transfer adds the destination stock');
select is((select sum(quantity) from public.stock_movements
  where reference_id = current_setting('test.transfer_id')::uuid and reference_type = 'stock_transfer'),
  0::bigint, 'transfer balances both ledger entries');
select is((select count(*) from public.check_stock_integrity()), 0::bigint, 'all visible stock reconciles to the ledger');

select * from finish(true);
rollback;
