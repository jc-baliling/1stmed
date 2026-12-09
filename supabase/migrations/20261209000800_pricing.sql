begin;

create or replace function public._price_cart(p_branch uuid, p_role text, p_payload jsonb)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_vat_rate numeric := (public.get_setting('vat_rate', p_branch, '12') #>> '{}')::numeric;
  v_senior jsonb := public.get_setting('senior_pwd', p_branch, '{"enabled":true,"rate":20,"vat_exempt":true}');
  v_caps jsonb := public.get_setting('manual_discount_caps', p_branch, '{"cashier":5,"pharmacist":5,"manager":20,"owner":100}');
  v_cap numeric := coalesce((v_caps ->> p_role)::numeric, 0);
  v_senior_rate numeric := (v_senior ->> 'rate')::numeric;
  v_discounts jsonb := coalesce(p_payload -> 'discounts', '[]');
  v_items jsonb := p_payload -> 'items';
  v_lines jsonb := '[]';
  v_row record;
  v_product public.products;
  v_unit public.product_units;
  v_batch_id uuid;
  v_unit_id uuid;
  v_unit_name text;
  v_factor integer;
  v_qty integer;
  v_base bigint;
  v_unit_price numeric;
  v_gross numeric;
  v_manual jsonb;
  v_manual_value numeric;
  v_manual_rate numeric;
  v_manual_amount numeric;
  v_statutory jsonb;
  v_statutory_amount numeric;
  v_statutory_count integer;
  v_after_manual numeric;
  v_net numeric;
  v_exemption numeric;
  v_line_total numeric;
  v_line_vat numeric;
  v_line_vatable numeric;
  v_line_exempt numeric;
  v_line_zero numeric;
  v_subtotal numeric := 0;
  v_total_exemption numeric := 0;
  v_total_discount numeric := 0;
  v_total_vat numeric := 0;
  v_vatable_sales numeric := 0;
  v_exempt_sales numeric := 0;
  v_zero_sales numeric := 0;
  v_grand_total numeric := 0;
begin
  if p_branch is null or coalesce(p_role, '') not in ('cashier','pharmacist','manager','owner') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if jsonb_typeof(v_items) is distinct from 'array' or v_items = '[]'::jsonb
    or jsonb_typeof(v_discounts) is distinct from 'array' then
    raise exception 'invalid_cart' using errcode = '22023';
  end if;
  if v_vat_rate is null or v_vat_rate not between 0 and 100
    or v_senior_rate is null or v_senior_rate not between 0 and 100
    or v_cap not between 0 and 100
    or public.get_setting('prices_include_vat', p_branch, 'true') <> 'true'::jsonb then
    raise exception 'invalid_pricing_settings';
  end if;
  if exists (
    select 1 from jsonb_array_elements(v_discounts) as discount(value)
    where coalesce(discount.value ->> 'type', '') not in ('senior','pwd')
      or coalesce(btrim(discount.value ->> 'id_no'), '') = ''
      or (discount.value ? 'item_indexes' and jsonb_typeof(discount.value -> 'item_indexes') <> 'array')
  ) then
    raise exception 'invalid_discount' using errcode = '22023';
  end if;

  for v_row in
    select item.value, (item.position - 1)::int as item_index
    from jsonb_array_elements(v_items) with ordinality as item(value, position)
  loop
    v_qty := (v_row.value ->> 'qty')::integer;
    v_unit_id := (v_row.value ->> 'unit_id')::uuid;
    v_batch_id := (v_row.value ->> 'batch_id')::uuid;
    if v_qty is null or v_qty <= 0 then raise exception 'invalid_quantity' using errcode = '22023'; end if;
    select * into v_product from public.products
    where id = (v_row.value ->> 'product_id')::uuid and is_active and deleted_at is null;
    if not found then raise exception 'product_unavailable'; end if;
    -- TODO(phase4): replace with prescription verification.
    if v_product.rx_class <> 'otc' or v_product.requires_pharmacist then raise exception 'rx_not_enabled'; end if;

    if v_unit_id is null then
      v_unit_name := v_product.base_unit;
      v_factor := 1;
      v_unit_price := v_product.selling_price;
    else
      select * into v_unit from public.product_units where id = v_unit_id and product_id = v_product.id;
      if not found then raise exception 'invalid_unit' using errcode = '22023'; end if;
      v_unit_name := v_unit.unit_name;
      v_factor := v_unit.conversion_factor;
      v_unit_price := coalesce(v_unit.price, v_product.selling_price * v_factor);
    end if;
    v_base := v_qty::bigint * v_factor;
    if v_base > 2147483647 then raise exception 'invalid_quantity' using errcode = '22023'; end if;

    v_gross := round(v_unit_price * v_qty, 2);
    v_manual := nullif(v_row.value -> 'manual_discount', 'null'::jsonb);
    v_manual_amount := 0;
    v_manual_rate := 0;
    if v_manual is not null then
      v_manual_value := (v_manual ->> 'value')::numeric;
      if v_manual_value is null or v_manual_value < 0 or v_manual_value = 'NaN'::numeric then
        raise exception 'invalid_discount' using errcode = '22023';
      end if;
      case v_manual ->> 'type'
        when 'percent' then
          if v_manual_value > 100 then raise exception 'invalid_discount' using errcode = '22023'; end if;
          v_manual_rate := v_manual_value;
          v_manual_amount := round(v_gross * v_manual_value / 100, 2);
        when 'amount' then
          if v_manual_value > v_gross or v_manual_value <> round(v_manual_value, 2) then
            raise exception 'invalid_discount' using errcode = '22023';
          end if;
          v_manual_amount := v_manual_value;
          v_manual_rate := coalesce(100 * v_manual_value / nullif(v_gross, 0), 0);
        else
          raise exception 'invalid_discount' using errcode = '22023';
      end case;
      -- A5 replaces this rejection with recorded, rate-limited manager approval.
      if v_manual_rate > v_cap then raise exception 'discount_cap_exceeded'; end if;
    end if;

    v_statutory := null;
    if v_product.senior_pwd_eligible and coalesce((v_senior ->> 'enabled')::boolean, false) then
      select count(*), (jsonb_agg(discount.value) -> 0) into v_statutory_count, v_statutory
      from jsonb_array_elements(v_discounts) discount(value)
      where not (discount.value ? 'item_indexes')
        or discount.value -> 'item_indexes' @> jsonb_build_array(v_row.item_index);
      if v_statutory_count > 1 then raise exception 'invalid_discount' using errcode = '22023'; end if;
    end if;

    v_after_manual := v_gross - v_manual_amount;
    v_net := v_after_manual;
    v_exemption := 0;
    v_statutory_amount := 0;
    v_line_vat := 0;
    v_line_vatable := 0;
    v_line_exempt := 0;
    v_line_zero := 0;
    if v_statutory is not null and coalesce((v_senior ->> 'vat_exempt')::boolean, false) then
      if v_product.vat_type = 'vatable' then
        v_net := round(v_after_manual * 100 / (100 + v_vat_rate), 2);
        v_exemption := v_after_manual - v_net;
      end if;
      v_statutory_amount := round(v_net * v_senior_rate / 100, 2);
      v_line_total := v_net - v_statutory_amount;
      v_line_exempt := v_net;
    else
      if v_statutory is not null then v_statutory_amount := round(v_net * v_senior_rate / 100, 2); end if;
      v_line_total := v_net - v_statutory_amount;
      case v_product.vat_type
        when 'vatable' then
          v_line_vat := round(v_line_total * v_vat_rate / (100 + v_vat_rate), 2);
          v_line_vatable := v_line_total - v_line_vat;
        when 'exempt' then v_line_exempt := v_line_total;
        when 'zero' then v_line_zero := v_line_total;
      end case;
    end if;

    v_subtotal := v_subtotal + v_gross;
    v_total_exemption := v_total_exemption + v_exemption;
    v_total_discount := v_total_discount + v_manual_amount + v_statutory_amount;
    v_total_vat := v_total_vat + v_line_vat;
    v_vatable_sales := v_vatable_sales + v_line_vatable;
    v_exempt_sales := v_exempt_sales + v_line_exempt;
    v_zero_sales := v_zero_sales + v_line_zero;
    v_grand_total := v_grand_total + v_line_total;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'item_index', v_row.item_index, 'product_id', v_product.id, 'product_name', v_product.brand_name,
      'unit_id', v_unit_id, 'unit_name', v_unit_name, 'conversion_factor', v_factor,
      'batch_id', v_batch_id, 'qty', v_qty, 'base_qty', v_base,
      'unit_price', v_unit_price, 'line_gross', v_gross, 'line_total', v_line_total,
      'vat_type', v_product.vat_type, 'vat_amount', v_line_vat, 'vatable_sales', v_line_vatable,
      'vat_exempt_sales', v_line_exempt, 'zero_rated_sales', v_line_zero,
      'vat_exemption_amount', v_exemption, 'discount_amount', v_manual_amount + v_statutory_amount,
      'manual_discount_amount', v_manual_amount, 'manual_discount_rate', v_manual_rate,
      'statutory_discount_type', v_statutory ->> 'type', 'statutory_discount_id_no', v_statutory ->> 'id_no',
      'statutory_discount_amount', v_statutory_amount,
      'statutory_discount_rate', case when v_statutory is not null then v_senior_rate else 0 end
    ));
  end loop;
  if v_grand_total <> v_subtotal - v_total_exemption - v_total_discount then raise exception 'pricing_mismatch'; end if;
  return jsonb_build_object('lines', v_lines, 'warnings', '[]'::jsonb, 'totals', jsonb_build_object(
    'subtotal', v_subtotal, 'discount_total', v_total_discount, 'vat_exemption_amount', v_total_exemption,
    'vat_amount', v_total_vat, 'vatable_sales', v_vatable_sales, 'vat_exempt_sales', v_exempt_sales,
    'zero_rated_sales', v_zero_sales, 'grand_total', v_grand_total
  ));
end $$;

create or replace function public.preview_cart(p_payload jsonb)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_role text := coalesce(public.jwt_role(), '');
  v_branch uuid;
  v_today date;
  v_days integer;
  v_price jsonb;
  v_warnings jsonb;
begin
  if auth.uid() is null or v_role not in ('cashier','pharmacist','manager','owner') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_branch := case when v_role = 'owner' then (p_payload ->> 'branch_id')::uuid else public.jwt_branch() end;
  select (now() at time zone branch.timezone)::date into v_today
  from public.branches branch where branch.id = v_branch and branch.is_active;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  v_days := (public.get_setting('near_expiry_days', v_branch, '90') #>> '{}')::integer;
  v_price := public._price_cart(v_branch, v_role, p_payload);

  with lines as (
    select * from jsonb_to_recordset(v_price -> 'lines') as line(
      item_index int, product_id uuid, batch_id uuid, base_qty int
    )
  ), demand as (
    select product_id, sum(base_qty) as qty from lines group by product_id
  ), selected_demand as (
    select product_id, batch_id, sum(base_qty) as qty from lines where batch_id is not null group by product_id, batch_id
  ), stock as (
    select batch.product_id, batch.id, batch.expiry_date, level.quantity
    from public.batches batch join public.stock_levels level
      on level.branch_id = batch.branch_id and level.batch_id = batch.id
    where batch.branch_id = v_branch and batch.expiry_date >= v_today and level.quantity > 0
      and exists (select 1 from demand where demand.product_id = batch.product_id)
  ), available as (
    select demand.product_id, demand.qty,
      coalesce(sum(stock.quantity), 0) as on_hand
    from demand left join stock on stock.product_id = demand.product_id
    group by demand.product_id, demand.qty
  ), warnings as (
    select line.item_index, line.product_id, warning.code
    from lines line
    join available on available.product_id = line.product_id
    join public.products product on product.id = line.product_id
    left join selected_demand selected on selected.product_id = line.product_id and selected.batch_id = line.batch_id
    left join stock chosen on chosen.product_id = line.product_id and chosen.id = line.batch_id
    left join lateral (
      select min(expiry_date) as expiry_date from stock
      where stock.product_id = line.product_id and (line.batch_id is null or stock.id = line.batch_id)
    ) eligible on true
    cross join lateral (values
      ('insufficient_stock', available.on_hand < available.qty or (line.batch_id is not null and coalesce(chosen.quantity, 0) < selected.qty)),
      ('low_stock', available.on_hand >= available.qty and available.on_hand - available.qty <= product.reorder_level),
      ('near_expiry', eligible.expiry_date <= v_today + v_days)
    ) warning(code, enabled)
    where warning.enabled
  )
  select coalesce(jsonb_agg(to_jsonb(warnings) order by item_index, code), '[]') into v_warnings from warnings;
  return v_price || jsonb_build_object(
    'warnings', v_warnings,
    'lines', (select jsonb_agg(line.value - 'statutory_discount_id_no' order by line.position)
      from jsonb_array_elements(v_price -> 'lines') with ordinality as line(value, position))
  );
end $$;

revoke all on function public._price_cart(uuid, text, jsonb), public.preview_cart(jsonb)
from public, anon, authenticated;
grant execute on function public.preview_cart(jsonb) to authenticated;

commit;
