-- Development project only. This creates synthetic catalog and POS test fixtures.
begin;

insert into public.branches (code, name)
values ('POS-LOAD', 'POS load test')
on conflict (code) do nothing;

insert into public.registers (branch_id, name, config)
select branch.id, register.name,
  '{"print_mode":"none","paper_width":80,"auto_print":false,"open_drawer_on_cash":false}'::jsonb
from public.branches branch cross join (values ('Load Register 1'), ('Load Register 2')) as register(name)
where branch.code = 'POS-LOAD'
on conflict (branch_id, name) do nothing;

insert into public.products (
  sku, barcode, brand_name, generic_name, strength, dosage_form, rx_class,
  selling_price, vat_type, cost_price
)
select 'POS-LOAD-' || lpad(item::text, 5, '0'), '991000' || lpad(item::text, 7, '0'),
  'Load fixture ' || item, 'Synthetic product ' || item, '100 mg', 'Tablet',
  case when item = 3 then 'rx' else 'otc' end,
  case when item <= 3 then 112 else 10 + item % 199 end, 'vatable', 5
from generate_series(1, 5000) as items(item)
on conflict (sku) do nothing;

insert into public.batches (branch_id, product_id, batch_no, expiry_date, cost_price)
select branch.id, product.id, 'POS-LOAD-OPENING', current_date + 365, 5
from public.branches branch cross join public.products product
where branch.code = 'POS-LOAD' and product.sku like 'POS-LOAD-%'
on conflict (branch_id, product_id, batch_no) do nothing;

insert into public.stock_movements (branch_id, product_id, batch_id, type, quantity, reference_type)
select batch.branch_id, batch.product_id, batch.id, 'purchase',
  case product.sku when 'POS-LOAD-00001' then 1 when 'POS-LOAD-00002' then 5 else 30 end,
  'dev_pos_load_seed'
from public.batches batch
join public.branches branch on branch.id = batch.branch_id and branch.code = 'POS-LOAD'
join public.products product on product.id = batch.product_id and product.sku like 'POS-LOAD-%'
where batch.batch_no = 'POS-LOAD-OPENING'
  and not exists (select 1 from public.stock_movements move
    where move.batch_id = batch.id and move.reference_type = 'dev_pos_load_seed');

commit;
