begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(8);

select set_config('test.inventory_id', gen_random_uuid()::text, true);
insert into public.branches (id, code, name)
values (current_setting('test.inventory_id')::uuid, current_setting('test.inventory_id'), 'Test branch');
insert into public.products (id, sku, brand_name, generic_name, rx_class, vat_type, selling_price)
values (current_setting('test.inventory_id')::uuid, current_setting('test.inventory_id'),
  'Test brand', 'Test generic', 'otc', 'vatable', 20);
insert into public.batches (id, branch_id, product_id, batch_no, expiry_date, cost_price)
values (current_setting('test.inventory_id')::uuid, current_setting('test.inventory_id')::uuid,
  current_setting('test.inventory_id')::uuid, 'TEST', current_date + 120, 12);

select lives_ok($sql$
  insert into public.stock_movements (branch_id, product_id, batch_id, type, quantity)
  values (current_setting('test.inventory_id')::uuid, current_setting('test.inventory_id')::uuid,
    current_setting('test.inventory_id')::uuid, 'purchase', 5)
$sql$, 'a purchase creates a stock level');
select is((select quantity from public.stock_levels where batch_id = current_setting('test.inventory_id')::uuid),
  5, 'stock level matches the purchase');
select lives_ok($sql$
  insert into public.stock_movements (branch_id, product_id, batch_id, type, quantity)
  values (current_setting('test.inventory_id')::uuid, current_setting('test.inventory_id')::uuid,
    current_setting('test.inventory_id')::uuid, 'sale', -2)
$sql$, 'a sale reduces an existing stock level');
select throws_ok($sql$
  insert into public.stock_movements (branch_id, product_id, batch_id, type, quantity)
  values (current_setting('test.inventory_id')::uuid, current_setting('test.inventory_id')::uuid,
    current_setting('test.inventory_id')::uuid, 'sale', -4)
$sql$, 'P0001', 'insufficient_stock', 'a sale cannot make stock negative');
select throws_ok($sql$
  update public.stock_movements set notes = 'changed' where batch_id = current_setting('test.inventory_id')::uuid
$sql$, 'P0001', 'ledger_is_append_only', 'ledger updates are blocked');
select throws_ok($sql$
  delete from public.stock_movements where batch_id = current_setting('test.inventory_id')::uuid
$sql$, 'P0001', 'ledger_is_append_only', 'ledger deletes are blocked');

select is((select quantity from public.stock_levels where batch_id = current_setting('test.inventory_id')::uuid),
  3, 'the rejected movement leaves stock unchanged');
select is(
  (select sum(quantity) from public.stock_movements where batch_id = current_setting('test.inventory_id')::uuid),
  (select quantity::bigint from public.stock_levels where batch_id = current_setting('test.inventory_id')::uuid),
  'the ledger and the stock level reconcile');

select * from finish(true);
rollback;
