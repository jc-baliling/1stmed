begin;

create index if not exists sales_overview_completed_idx
  on public.sales (completed_at desc)
  where status in ('completed', 'partially_refunded');
create index if not exists sale_items_sale_product_idx
  on public.sale_items (sale_id, product_id);

create or replace view public.v_owner_overview_sales with (security_invoker = true) as
select id, branch_id, cashier_id, receipt_no, completed_at, grand_total, status
from public.sales
where status in ('completed', 'partially_refunded');

revoke all on public.v_owner_overview_sales from public, anon, authenticated;
grant select on public.v_owner_overview_sales to authenticated;

create or replace function public.owner_overview(
  p_from timestamptz,
  p_to timestamptz,
  p_branch_id uuid default null
)
returns jsonb
language plpgsql stable security invoker
set search_path = ''
set timezone = 'UTC'
as $$
declare
  v_role text := coalesce(public.jwt_role(), '');
  v_branch uuid;
  v_compare_from timestamptz;
  v_result jsonb;
begin
  if auth.uid() is null or v_role not in ('owner', 'manager') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or not isfinite(p_from) or not isfinite(p_to) or p_from >= p_to then
    raise exception 'invalid_overview_period' using errcode = '22023';
  end if;

  v_branch := case when v_role = 'manager' then public.jwt_branch() else p_branch_id end;
  if v_role = 'manager' and v_branch is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_compare_from := p_from - (p_to - p_from);

  with scoped_sales as materialized (
    select sale.*, (sale.completed_at >= p_from) as current_period,
      extract(hour from sale.completed_at at time zone 'Asia/Manila')::int as manila_hour,
      sale.grand_total - coalesce(refund.amount, 0) as net_sales
    from public.v_owner_overview_sales sale
    left join lateral (
      select sum(refund.amount) as amount
      from public.refunds refund
      where refund.sale_id = sale.id
    ) refund on true
    where sale.completed_at >= v_compare_from and sale.completed_at < p_to
      and (v_branch is null or sale.branch_id = v_branch)
  ), sales_totals as (
    select
      coalesce(sum(net_sales) filter (where current_period), 0) as sales,
      coalesce(sum(net_sales) filter (where not current_period), 0) as sales_prev,
      count(*) filter (where current_period) as transactions,
      count(*) filter (where not current_period) as transactions_prev
    from scoped_sales
  ), line_totals as (
    select sale.current_period,
      sum(item.line_total - item.vat_amount) as ex_vat,
      sum(item.cost_snapshot * item.base_qty) as cost
    from scoped_sales sale
    join public.sale_items item on item.sale_id = sale.id
    where v_role = 'owner'
    group by sale.current_period
  ), margin as (
    select
      max(round(100 * (ex_vat - cost) / nullif(ex_vat, 0), 2)) filter (where current_period) as current_pct,
      max(round(100 * (ex_vat - cost) / nullif(ex_vat, 0), 2)) filter (where not current_period) as previous_pct
    from line_totals
  ), hourly_sales as (
    select manila_hour, sum(net_sales) as sales
    from scoped_sales
    where current_period
    group by manila_hour
  ), hours as (
    select generate_series(least(8, min(manila_hour)), greatest(20, max(manila_hour))) as hour
    from hourly_sales
  ), payment_totals as (
    select payment.method, sum(payment.amount) as amount
    from scoped_sales sale
    join public.payments payment on payment.sale_id = sale.id
    where sale.current_period
    group by payment.method
  ), payment_mix as (
    select method, amount, coalesce(round(100 * amount / nullif(sum(amount) over (), 0), 2), 0) as pct
    from payment_totals
  ), top_products as (
    select item.product_id, max(item.product_name_snapshot) as name,
      sum(item.base_qty) as units, sum(item.line_total) as revenue
    from scoped_sales sale
    join public.sale_items item on item.sale_id = sale.id
    where sale.current_period
    group by item.product_id
    order by units desc, revenue desc, item.product_id
    limit 5
  ), recent_sales as (
    select sale.id, sale.receipt_no, sale.completed_at, profile.full_name as cashier,
      coalesce((select sum(item.base_qty) from public.sale_items item where item.sale_id = sale.id), 0) as items,
      sale.net_sales as total, sale.status
    from (
      select id, receipt_no, completed_at, cashier_id, net_sales, status
      from scoped_sales
      where current_period
      order by completed_at desc, id
      limit 10
    ) sale
    left join public.profiles profile on profile.id = sale.cashier_id
  ), expiring as (
    select count(*) as batches,
      case when v_role = 'owner' then coalesce(sum(batch.cost_value), 0) end as cost_value
    from public.v_expiry_board batch
    where (v_branch is null or batch.branch_id = v_branch)
      and batch.bucket in ('d30', 'd90')
  ), rx_pending as (
    select count(*) as count, coalesce(max(rx.age_minutes), 0) as oldest_minutes
    from public.v_rx_queue rx
    where v_branch is null or rx.branch_id = v_branch
  )
  select jsonb_build_object(
    'period', jsonb_build_object(
      'from', p_from, 'to', p_to, 'compare_from', v_compare_from, 'compare_to', p_from
    ),
    'kpis', jsonb_build_object(
      'sales', totals.sales, 'sales_prev', totals.sales_prev,
      'transactions', totals.transactions, 'transactions_prev', totals.transactions_prev,
      'avg_basket', coalesce(round(totals.sales / nullif(totals.transactions, 0), 2), 0),
      'avg_basket_prev', coalesce(round(totals.sales_prev / nullif(totals.transactions_prev, 0), 2), 0)
    ) || case when v_role = 'owner' then jsonb_build_object(
      'gross_margin_pct', coalesce(margin.current_pct, 0),
      'gross_margin_pct_prev', coalesce(margin.previous_pct, 0)
    ) else '{}'::jsonb end,
    'hourly', (
      select jsonb_agg(jsonb_build_object('hour', hours.hour, 'sales', coalesce(hourly.sales, 0)) order by hours.hour)
      from hours left join hourly_sales hourly on hourly.manila_hour = hours.hour
    ),
    'payment_mix', coalesce((
      select jsonb_agg(to_jsonb(payment) order by payment.amount desc, payment.method) from payment_mix payment
    ), '[]'::jsonb),
    'top_products', coalesce((
      select jsonb_agg(to_jsonb(product) order by product.units desc, product.revenue desc, product.product_id) from top_products product
    ), '[]'::jsonb),
    'attention', jsonb_build_object(
      'low_stock', (select count(*) from public.v_low_stock low where v_branch is null or low.branch_id = v_branch),
      'expiring_90', jsonb_strip_nulls(to_jsonb(expiring)),
      'rx_pending', to_jsonb(rx_pending),
      'open_shifts', (
        select count(*) from public.shifts shift
        where shift.status = 'open' and (v_branch is null or shift.branch_id = v_branch)
      )
    ),
    'recent_sales', coalesce((
      select jsonb_agg(to_jsonb(sale) order by sale.completed_at desc, sale.id) from recent_sales sale
    ), '[]'::jsonb)
  )
  into v_result
  from sales_totals totals cross join margin cross join expiring cross join rx_pending;

  return v_result;
end;
$$;

revoke all on function public.owner_overview(timestamptz, timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.owner_overview(timestamptz, timestamptz, uuid) to authenticated;

commit;
