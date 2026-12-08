create view public.v_inventory_batches with (security_invoker = true) as
select batch.id, batch.branch_id, batch.product_id, batch.batch_no, batch.expiry_date,
  batch.cost_price, batch.supplier_id, product.sku, product.brand_name, product.generic_name,
  coalesce(level.quantity, 0) as quantity,
  batch.expiry_date - (now() at time zone branch.timezone)::date as days_to_expiry
from public.batches batch
join public.products product on product.id = batch.product_id
join public.branches branch on branch.id = batch.branch_id
left join public.stock_levels level on level.branch_id = batch.branch_id and level.batch_id = batch.id;

create view public.v_inventory_movements with (security_invoker = true) as
select movement.id, movement.branch_id, movement.product_id, movement.type, movement.quantity,
  movement.user_id, movement.notes, movement.created_at,
  (movement.created_at at time zone branch.timezone)::date as movement_date,
  product.sku, product.brand_name, batch.batch_no, profile.full_name,
  concat_ws(' ', product.sku, product.brand_name, product.generic_name) as product_search
from public.stock_movements movement
join public.products product on product.id = movement.product_id
join public.batches batch on batch.id = movement.batch_id
join public.branches branch on branch.id = movement.branch_id
left join public.profiles profile on profile.id = movement.user_id;

create function public.get_inventory_summary(p_branch uuid)
returns table (sku_count bigint, stock_value numeric, low_count bigint, expiring_count bigint)
language sql stable security invoker
set search_path = ''
as $$
  select count(*),
    coalesce(sum(overview.stock_value_at_cost), 0),
    (select count(*) from public.v_low_stock low where low.branch_id = p_branch),
    (select count(*) from public.v_expiry_board expiry
      where expiry.branch_id = p_branch and expiry.days_to_expiry between 0 and 90)
  from public.v_stock_overview overview
  where overview.branch_id = p_branch;
$$;

revoke all on public.v_inventory_batches, public.v_inventory_movements from public, anon, authenticated;
grant select on public.v_inventory_batches, public.v_inventory_movements to authenticated;
revoke all on function public.get_inventory_summary(uuid) from public, anon;
grant execute on function public.get_inventory_summary(uuid) to authenticated;
