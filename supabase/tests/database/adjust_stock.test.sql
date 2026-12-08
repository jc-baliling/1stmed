begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(12);

select set_config('test.branch_a', gen_random_uuid()::text, true);
select set_config('test.branch_b', gen_random_uuid()::text, true);
select set_config('test.expired', gen_random_uuid()::text, true);
select set_config('test.inventory_user', gen_random_uuid()::text, true);
insert into auth.users (id) values (current_setting('test.inventory_user')::uuid);
insert into public.branches (id, code, name)
select id::uuid, id, 'Test branch'
from unnest(array[current_setting('test.branch_a'), current_setting('test.branch_b')]) fixture(id);
insert into public.products (id, sku, brand_name, generic_name, rx_class, vat_type, selling_price)
values (current_setting('test.branch_a')::uuid, current_setting('test.branch_a'),
  'Test brand', 'Test generic', 'otc', 'vatable', 700);
insert into public.batches (id, branch_id, product_id, batch_no, expiry_date, cost_price)
values
  (current_setting('test.branch_a')::uuid, current_setting('test.branch_a')::uuid,
    current_setting('test.branch_a')::uuid, 'CURRENT', current_date + 120, 600),
  (current_setting('test.branch_b')::uuid, current_setting('test.branch_b')::uuid,
    current_setting('test.branch_a')::uuid, 'CURRENT', current_date + 120, 600),
  (current_setting('test.expired')::uuid, current_setting('test.branch_a')::uuid,
    current_setting('test.branch_a')::uuid, 'EXPIRED', current_date - 2, 600);
insert into public.stock_movements (branch_id, product_id, batch_id, type, quantity)
select branch_id, product_id, id, 'purchase', 5 from public.batches
where product_id = current_setting('test.branch_a')::uuid;
insert into public.settings (branch_id, key, value)
values (current_setting('test.branch_a')::uuid, 'writeoff_approval_threshold', '1000');

select set_config('request.jwt.claims', jsonb_build_object(
  'sub', current_setting('test.inventory_user'), 'role', 'authenticated',
  'app_role', 'inventory_clerk', 'branch_id', current_setting('test.branch_a'))::text, true);
set local role authenticated;

select throws_ok($sql$
  select public.adjust_stock(current_setting('test.branch_a')::uuid, -1, 'adjustment', ' ')
$sql$, '22023', 'reason_required', 'an adjustment needs a reason');
select throws_ok($sql$
  select public.adjust_stock(current_setting('test.branch_a')::uuid, 1, 'damage', 'Damaged stock')
$sql$, '22023', 'invalid_adjustment', 'damage must remove stock');
select throws_ok($sql$
  select public.adjust_stock(current_setting('test.expired')::uuid, 1, 'adjustment', 'Recount')
$sql$, 'P0001', 'batch_expired', 'expired stock cannot be increased');
select throws_ok($sql$
  select public.adjust_stock(current_setting('test.branch_a')::uuid, -2, 'damage', 'Damaged stock')
$sql$, 'P0001', 'approval_required', 'large adjustments require a manager');
select throws_ok($sql$
  select public.adjust_stock(current_setting('test.branch_b')::uuid, -1, 'adjustment', 'Recount')
$sql$, '42501', 'forbidden', 'clerk cannot adjust another branch');
select throws_ok($sql$
  select public.adjust_stock(current_setting('test.branch_a')::uuid, -6, 'adjustment', 'Recount')
$sql$, 'P0001', 'insufficient_stock', 'an adjustment cannot overdraw stock');
select lives_ok($sql$
  select public.adjust_stock(current_setting('test.branch_a')::uuid, -1, 'adjustment', 'Recount')
$sql$, 'a clerk can adjust within the approval threshold');

select set_config('request.jwt.claims', jsonb_build_object(
  'sub', current_setting('test.inventory_user'), 'role', 'authenticated',
  'app_role', 'manager', 'branch_id', current_setting('test.branch_a'))::text, true);
select lives_ok($sql$
  select public.adjust_stock(current_setting('test.branch_a')::uuid, -2, 'damage', 'Damaged stock')
$sql$, 'manager can approve a large adjustment');
select is((select quantity from public.stock_levels where batch_id = current_setting('test.branch_a')::uuid),
  2, 'only successful adjustments affect stock');
select is((select count(*) from public.stock_movements
  where batch_id = current_setting('test.branch_a')::uuid and reference_type = 'adjustment'),
  2::bigint, 'each successful adjustment records one movement');
select is((select count(*) from public.check_stock_integrity()), 0::bigint, 'adjustments reconcile to the ledger');

select set_config('request.jwt.claims', jsonb_build_object(
  'sub', current_setting('test.inventory_user'), 'role', 'authenticated',
  'app_role', 'cashier', 'branch_id', current_setting('test.branch_a'))::text, true);
select throws_ok($sql$
  select public.adjust_stock(current_setting('test.branch_a')::uuid, -1, 'adjustment', 'Recount')
$sql$, '42501', 'forbidden', 'cashiers cannot adjust stock');

select * from finish(true);
rollback;
