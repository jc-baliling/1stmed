create view public.v_stock_overview with (security_invoker = true) as
with stock as (
  select level.branch_id, level.product_id, sum(level.quantity) as on_hand,
    min(batch.expiry_date) filter (where level.quantity > 0) as nearest_expiry,
    sum(level.quantity * batch.cost_price) as stock_value_at_cost
  from public.stock_levels level
  join public.batches batch on batch.id = level.batch_id
  group by level.branch_id, level.product_id
)
select branch.id as branch_id, product.id as product_id, product.sku, product.brand_name,
  product.generic_name, product.strength, product.dosage_form, product.category_id,
  coalesce(stock.on_hand, 0) as on_hand, stock.nearest_expiry,
  coalesce(stock.stock_value_at_cost, 0) as stock_value_at_cost,
  product.reorder_level, coalesce(stock.on_hand, 0) <= product.reorder_level as is_low
from public.branches branch
cross join public.products product
left join stock on stock.branch_id = branch.id and stock.product_id = product.id
where branch.is_active and (product.deleted_at is null or stock.on_hand > 0)
  and (product.is_active or stock.on_hand > 0);

create view public.v_expiry_board with (security_invoker = true) as
select batch.branch_id, product.id as product_id, product.sku, product.brand_name,
  product.generic_name, batch.id as batch_id, batch.batch_no, batch.expiry_date,
  expiry.days_to_expiry, level.quantity, level.quantity * batch.cost_price as cost_value,
  case
    when expiry.days_to_expiry < 0 then 'expired'
    when expiry.days_to_expiry <= 30 then 'd30'
    when expiry.days_to_expiry <= 90 then 'd90'
    when expiry.days_to_expiry <= 180 then 'd180'
    else 'ok'
  end as bucket
from public.stock_levels level
join public.batches batch on batch.id = level.batch_id
join public.products product on product.id = batch.product_id
join public.branches branch on branch.id = batch.branch_id
cross join lateral (
  select batch.expiry_date - (now() at time zone branch.timezone)::date as days_to_expiry
) expiry
where level.quantity > 0;

create view public.v_low_stock with (security_invoker = true) as
select overview.*, greatest(product.reorder_qty, overview.reorder_level::bigint * 2 - overview.on_hand)
  as suggested_reorder
from public.v_stock_overview overview
join public.products product on product.id = overview.product_id
where overview.is_low and product.is_active and product.deleted_at is null;

revoke all on public.v_stock_overview, public.v_expiry_board, public.v_low_stock from public, anon, authenticated;
grant select on public.v_stock_overview, public.v_expiry_board, public.v_low_stock to authenticated;
