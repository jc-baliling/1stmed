begin;

alter table public.sales add column if not exists checkout_warnings jsonb not null default '[]';
alter table public.sale_items
  add column if not exists cart_line_index integer,
  add column if not exists rx_class_snapshot text not null default 'otc';
create index if not exists sale_items_cart_line_idx on public.sale_items(sale_id,cart_line_index);

alter table public.dispensing_logs alter column pharmacist_id drop not null;
alter table public.dispensing_logs
  add column if not exists acknowledged_by uuid references public.profiles(id);

create or replace function public._checkout_result(p_sale public.sales,p_replayed boolean)
returns jsonb
language sql stable
set search_path = ''
as $$
  select jsonb_build_object(
    'sale_id',p_sale.id,'receipt_no',p_sale.receipt_no,'change_due',p_sale.change_due,
    'warnings',p_sale.checkout_warnings,'replayed',p_replayed,
    'rx_nos',coalesce((select jsonb_agg(distinct rx.rx_no order by rx.rx_no)
      from public.sale_items item join public.prescription_items written on written.id = item.prescription_item_id
      join public.prescriptions rx on rx.id = written.prescription_id where item.sale_id = p_sale.id),'[]'),
    'pharmacist_name',(select profile.full_name from public.dispensing_logs log
      join public.sale_items item on item.id = log.sale_item_id
      join public.profiles profile on profile.id = log.pharmacist_id where item.sale_id = p_sale.id
      order by log.created_at,log.id limit 1),
    'totals',jsonb_build_object(
      'subtotal',p_sale.subtotal,'vat_exemption_amount',p_sale.vat_exemption_amount,
      'discount_total',p_sale.discount_total,'vatable_sales',p_sale.vatable_sales,
      'vat_exempt_sales',p_sale.vat_exempt_sales,'zero_rated_sales',p_sale.zero_rated_sales,
      'vat_amount',p_sale.vat_amount,'grand_total',p_sale.grand_total
    )
  );
$$;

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

create or replace function public.checkout_sale(
  p_payload jsonb, p_idempotency_key uuid, p_register_id uuid, p_branch_id uuid default null
)
returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_role text := coalesce(public.jwt_role(), '');
  v_branch uuid;
  v_today date;
  v_shift uuid;
  v_sale public.sales;
  v_priced jsonb;
  v_clinical jsonb;
  v_clinical_line jsonb;
  v_near_days integer;
  v_warnings jsonb;
  v_movement_id uuid;
  v_last_logged_index integer := -1;
  v_approver uuid;
  v_approver_role text;
  v_cashier_cap numeric;
  v_totals record;
  v_payments jsonb := p_payload -> 'payments';
  v_payment record;
  v_applied numeric := 0;
  v_change numeric := 0;
  v_line record;
  v_batch record;
  v_override_expiry date;
  v_taken integer;
  v_allocated integer;
  v_used integer;
  v_before numeric;
  v_after numeric;
  v_manual numeric;
  v_statutory numeric;
  v_reserved jsonb := '{}';
  v_locked_batches uuid[];
  v_allocations jsonb := '[]';
  v_allocation jsonb;
  v_sale_item uuid;
begin
  if v_user is null or v_role not in ('cashier','pharmacist','manager','owner') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  v_branch := case when v_role = 'owner' then p_branch_id else public.jwt_branch() end;
  select (now() at time zone branch.timezone)::date into v_today
  from public.branches branch where branch.id = v_branch and branch.is_active;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  if p_idempotency_key is null then raise exception 'invalid_idempotency_key' using errcode = '22023'; end if;

  -- Serialize retries before locking a shift or allocating stock.
  perform pg_advisory_xact_lock(hashtextextended('checkout_sale:' || p_idempotency_key::text, 0));
  select * into v_sale from public.sales where idempotency_key = p_idempotency_key;
  if found then
    if v_sale.branch_id <> v_branch or v_sale.cashier_id <> v_user then
      raise exception 'forbidden' using errcode = '42501';
    end if;
    return public._checkout_result(v_sale, true);
  end if;

  select shift.id into v_shift
  from public.shifts shift
  where shift.branch_id = v_branch and shift.register_id = p_register_id
    and shift.cashier_id = v_user and shift.status = 'open'
  for update;
  if not found then raise exception 'shift_required'; end if;

  -- Keep catalog prices and prescription classification stable while this sale is built.
  perform 1 from public.products product
  where product.id in (
    select item.product_id from jsonb_to_recordset(p_payload -> 'items') as item(product_id uuid)
  ) order by product.id for share;

  -- A checkout may need both a manager and a pharmacist. Lock their profiles consistently.
  perform 1 from public.profiles profile
  where profile.id in ((p_payload #>> '{approver,user_id}')::uuid,(p_payload #>> '{pharmacist,user_id}')::uuid)
    and profile.is_active and exists (
      select 1 from public.user_roles assignment where assignment.user_id = profile.id
        and ((assignment.role = 'owner' and assignment.branch_id is null)
          or (assignment.role in ('manager','pharmacist') and assignment.branch_id = v_branch))
    )
  order by profile.id for update;
  begin
    v_priced := public._price_cart(v_branch, v_role, p_payload);
  exception when raise_exception then
    if sqlerrm <> 'discount_cap_exceeded' then raise; end if;
  end;
  if v_priced is null then
    if nullif(p_payload #>> '{approver,user_id}', '') is null
      or nullif(p_payload #>> '{approver,pin}', '') is null then
      raise exception 'discount_cap_exceeded';
    end if;
    v_approver := (p_payload #>> '{approver,user_id}')::uuid;
    v_approver_role := public._verify_manager_pin(v_approver, p_payload #>> '{approver,pin}', v_branch, false);
    -- Returning a rejection lets the attempt commit while sales and stock stay untouched.
    if v_approver_role is null then
      return jsonb_build_object('ok', false, 'error', 'discount_cap_exceeded');
    end if;
    begin
      v_priced := public._price_cart(v_branch, v_approver_role, p_payload);
    exception when raise_exception then
      if sqlerrm <> 'discount_cap_exceeded' then raise; end if;
      return jsonb_build_object('ok', false, 'error', 'discount_cap_exceeded');
    end;
    v_cashier_cap := coalesce((public.get_setting('manual_discount_caps', v_branch,
      '{"cashier":5,"pharmacist":5,"manager":20,"owner":100}') ->> v_role)::numeric, 0);
  end if;
  select * into v_totals from jsonb_to_record(v_priced -> 'totals') as totals(
    subtotal numeric, vat_exemption_amount numeric, discount_total numeric, vatable_sales numeric,
    vat_exempt_sales numeric, zero_rated_sales numeric, vat_amount numeric, grand_total numeric
  );
  if jsonb_typeof(v_payments) is distinct from 'array' then raise exception 'payment_mismatch'; end if;
  for v_payment in
    select * from jsonb_to_recordset(v_payments) as payment(method text, amount numeric, tendered numeric, reference_no text)
  loop
    if coalesce(v_payment.method, '') not in ('cash','card','gcash','maya','bank_transfer')
      or v_payment.amount is null or v_payment.amount not between 0.01 and 9999999999.99
      or v_payment.amount <> round(v_payment.amount, 2) then
      raise exception 'payment_mismatch';
    end if;
    v_applied := v_applied + v_payment.amount;
    if v_payment.method = 'cash' then
      if v_payment.tendered is null or v_payment.tendered not between v_payment.amount and 9999999999.99
        or v_payment.tendered <> round(v_payment.tendered, 2) then raise exception 'payment_mismatch'; end if;
      v_change := v_change + v_payment.tendered - v_payment.amount;
    else
      if coalesce(btrim(v_payment.reference_no), '') = '' then raise exception 'reference_required'; end if;
      if v_payment.tendered is not null then raise exception 'payment_mismatch'; end if;
    end if;
  end loop;
  if v_applied <> v_totals.grand_total then raise exception 'payment_mismatch'; end if;

  v_clinical := public._rx_checkout_context(v_branch,p_payload,v_priced,v_today);
  if v_clinical -> 'ok' = 'false'::jsonb then return v_clinical; end if;
  v_warnings := v_clinical -> 'allergy_warnings';
  v_near_days := (public.get_setting('near_expiry_days',v_branch,'90') #>> '{}')::integer;
  if v_near_days is null or v_near_days < 0 then raise exception 'invalid_near_expiry_setting'; end if;

  -- Acquire all candidate stock locks in a common order, regardless of overrides.
  select coalesce(array_agg(candidate.id), '{}'::uuid[]) into v_locked_batches
  from (
    select batch.id
    from public.batches batch join public.stock_levels level
      on level.branch_id = batch.branch_id and level.batch_id = batch.id
    where batch.branch_id = v_branch and level.quantity > 0 and batch.expiry_date >= v_today
      and exists (
        select 1 from jsonb_to_recordset(v_priced -> 'lines') as line(product_id uuid)
        where line.product_id = batch.product_id
      )
    order by batch.product_id, batch.expiry_date, batch.id
    for update of level
  ) candidate;

  for v_line in
    select line.value, priced.*
    from jsonb_array_elements(v_priced -> 'lines') as line(value)
    cross join lateral jsonb_to_record(line.value) as priced(
      item_index integer, product_id uuid, batch_id uuid, base_qty integer, conversion_factor integer,
      line_gross numeric, line_total numeric, vat_amount numeric, vat_exemption_amount numeric,
      manual_discount_amount numeric, statutory_discount_amount numeric
    )
    order by priced.product_id, (priced.batch_id is null), priced.item_index
  loop
    if v_line.batch_id is not null then
      select expiry_date into v_override_expiry from public.batches
      where id = v_line.batch_id and branch_id = v_branch and product_id = v_line.product_id;
      if not found then raise exception 'insufficient_stock' using detail = v_line.product_id::text; end if;
      if v_override_expiry < v_today then raise exception 'batch_expired'; end if;
    end if;

    v_allocated := 0;
    v_clinical_line := v_clinical -> 'lines' -> v_line.item_index;
    for v_batch in
      select batch.id, batch.cost_price, batch.expiry_date, level.quantity
      from public.batches batch join public.stock_levels level
        on level.branch_id = batch.branch_id and level.batch_id = batch.id
      where batch.branch_id = v_branch and batch.product_id = v_line.product_id
        and batch.id = any(v_locked_batches) and batch.expiry_date >= v_today and level.quantity > 0
        and (v_line.batch_id is null or batch.id = v_line.batch_id)
      order by batch.expiry_date, batch.id
    loop
      v_used := coalesce((v_reserved ->> v_batch.id::text)::integer, 0);
      v_taken := least(v_line.base_qty - v_allocated, v_batch.quantity - v_used);
      if v_taken <= 0 then continue; end if;
      if v_batch.expiry_date <= v_today + v_near_days then
        if v_clinical_line -> 'near_expiry_ack' is distinct from 'true'::jsonb then
          raise exception 'near_expiry_unacknowledged' using detail = v_line.product_id::text;
        end if;
        v_warnings := v_warnings || jsonb_build_array(jsonb_build_object(
          'code','near_expiry','item_index',v_line.item_index,'product_id',v_line.product_id,
          'batch_id',v_batch.id,'expiry_date',v_batch.expiry_date
        ));
      end if;
      v_reserved := jsonb_set(v_reserved, array[v_batch.id::text], to_jsonb(v_used + v_taken));
      v_before := v_allocated::numeric / v_line.base_qty;
      v_after := (v_allocated + v_taken)::numeric / v_line.base_qty;
      v_manual := round(v_line.manual_discount_amount * v_after, 2) - round(v_line.manual_discount_amount * v_before, 2);
      v_statutory := round(v_line.statutory_discount_amount * v_after, 2) - round(v_line.statutory_discount_amount * v_before, 2);
      v_allocations := v_allocations || jsonb_build_array(v_line.value || v_clinical_line || jsonb_build_object(
        'batch_id', v_batch.id, 'base_qty', v_taken, 'cost_snapshot', v_batch.cost_price,
        'qty', (v_allocated + v_taken) / v_line.conversion_factor - v_allocated / v_line.conversion_factor,
        'line_gross', round(v_line.line_gross * v_after, 2) - round(v_line.line_gross * v_before, 2),
        'line_total', round(v_line.line_total * v_after, 2) - round(v_line.line_total * v_before, 2),
        'vat_amount', round(v_line.vat_amount * v_after, 2) - round(v_line.vat_amount * v_before, 2),
        'vat_exemption_amount', round(v_line.vat_exemption_amount * v_after, 2) - round(v_line.vat_exemption_amount * v_before, 2),
        'discount_amount', v_manual + v_statutory,
        'manual_discount_amount', v_manual, 'statutory_discount_amount', v_statutory
      ));
      v_allocated := v_allocated + v_taken;
      exit when v_allocated = v_line.base_qty;
    end loop;
    if v_allocated <> v_line.base_qty then
      raise exception 'insufficient_stock' using detail = v_line.product_id::text;
    end if;
  end loop;

  insert into public.controlled_balances(branch_id,product_id)
  select distinct v_branch, item.product_id
  from jsonb_to_recordset(v_allocations) as item(product_id uuid,rx_class text)
  where item.rx_class = 'controlled'
  order by item.product_id on conflict (branch_id,product_id) do nothing;
  perform 1 from public.controlled_balances balance
  where balance.branch_id = v_branch and balance.product_id in (
    select item.product_id from jsonb_to_recordset(v_allocations) as item(product_id uuid,rx_class text)
    where item.rx_class = 'controlled'
  ) order by balance.product_id for update of balance;

  -- Allocate the receipt number only after stock, payments, and compliance are validated.
  insert into public.sales (
    branch_id, register_id, shift_id, cashier_id, receipt_no, subtotal, vat_exemption_amount,
    discount_total, vatable_sales, vat_exempt_sales, zero_rated_sales, vat_amount,
    grand_total, amount_paid, change_due, idempotency_key, notes, customer_id, checkout_warnings
  ) values (
    v_branch, p_register_id, v_shift, v_user, public.next_document_no(v_branch, 'RCPT', 'R'),
    v_totals.subtotal, v_totals.vat_exemption_amount, v_totals.discount_total, v_totals.vatable_sales,
    v_totals.vat_exempt_sales, v_totals.zero_rated_sales, v_totals.vat_amount,
    v_totals.grand_total, v_applied + v_change, v_change, p_idempotency_key, nullif(btrim(p_payload ->> 'notes'), ''),
    (v_clinical ->> 'customer_id')::uuid, v_warnings
  ) returning * into v_sale;

  for v_allocation in select part.value from jsonb_array_elements(v_allocations) as part(value)
    order by (part.value ->> 'item_index')::integer
  loop
    insert into public.sale_items (
      sale_id, branch_id, product_id, batch_id, unit_id, unit_name, conversion_factor, qty, base_qty,
      unit_price, line_gross, vat_exemption_amount, discount_amount, vat_amount,
      line_total, vat_type, cost_snapshot, product_name_snapshot, prescription_item_id, cart_line_index, rx_class_snapshot
    )
    select v_sale.id, v_branch, item.product_id, item.batch_id, item.unit_id, item.unit_name,
      item.conversion_factor, item.qty, item.base_qty, item.unit_price, item.line_gross,
      item.vat_exemption_amount, item.discount_amount, item.vat_amount, item.line_total,
      item.vat_type, item.cost_snapshot, item.product_name, item.prescription_item_id, item.item_index, item.rx_class
    from jsonb_to_record(v_allocation) as item(
      product_id uuid, batch_id uuid, unit_id uuid, unit_name text, conversion_factor integer,
      qty integer, base_qty integer, unit_price numeric, line_gross numeric,
      vat_exemption_amount numeric, discount_amount numeric, vat_amount numeric, line_total numeric,
      vat_type text, cost_snapshot numeric, product_name text, prescription_item_id uuid, item_index integer, rx_class text
    ) returning id into v_sale_item;
    if (v_allocation ->> 'item_index')::integer <> v_last_logged_index and (
      v_allocation ->> 'rx_class' in ('rx','controlled') or (v_allocation ->> 'requires_pharmacist')::boolean
      or v_allocation ->> 'allergy_ack_reason' is not null
    ) then
      insert into public.dispensing_logs(sale_item_id,prescription_item_id,pharmacist_id,
        counseling_done,allergy_ack_reason,substitution_note,acknowledged_by)
      values (v_sale_item,(v_allocation ->> 'prescription_item_id')::uuid,
        case when v_allocation ->> 'rx_class' in ('rx','controlled') or (v_allocation ->> 'requires_pharmacist')::boolean
          then (v_clinical ->> 'pharmacist_id')::uuid end,
        (v_clinical ->> 'counseling_done')::boolean,v_allocation ->> 'allergy_ack_reason',
        v_allocation ->> 'substitution_note',v_user);
      v_last_logged_index := (v_allocation ->> 'item_index')::integer;
    end if;

    if (v_allocation ->> 'manual_discount_amount')::numeric > 0 then
      insert into public.sale_discounts (sale_id, sale_item_id, type, rate, amount, approved_by)
      values (v_sale.id, v_sale_item, 'manual', (v_allocation ->> 'manual_discount_rate')::numeric,
        (v_allocation ->> 'manual_discount_amount')::numeric,
        case when (v_allocation ->> 'manual_discount_rate')::numeric > v_cashier_cap then v_approver end);
    end if;
    if v_allocation ->> 'statutory_discount_type' is not null then
      insert into public.sale_discounts (sale_id, sale_item_id, type, rate, amount, id_no)
      values (v_sale.id, v_sale_item, v_allocation ->> 'statutory_discount_type',
        (v_allocation ->> 'statutory_discount_rate')::numeric,
        (v_allocation ->> 'statutory_discount_amount')::numeric, v_allocation ->> 'statutory_discount_id_no');
    end if;
    insert into public.stock_movements (
      branch_id, product_id, batch_id, type, quantity, reference_type, reference_id, user_id
    ) values (v_branch, (v_allocation ->> 'product_id')::uuid, (v_allocation ->> 'batch_id')::uuid,
      'sale', -(v_allocation ->> 'base_qty')::integer, 'sale', v_sale.id, v_user)
    returning id into v_movement_id;
    if v_allocation ->> 'rx_class' = 'controlled' then
      perform public._register_controlled(v_branch,(v_allocation ->> 'product_id')::uuid,
        (v_allocation ->> 'batch_id')::uuid,'dispense',-(v_allocation ->> 'base_qty')::integer,
        v_movement_id,v_sale_item,v_allocation -> 'controlled_snapshot');
    end if;
  end loop;

  update public.prescription_items item set dispensed_qty = item.dispensed_qty + sold.base_qty
  from (
    select prescription_item_id,sum(base_qty) as base_qty
    from public.sale_items where sale_id = v_sale.id and prescription_item_id is not null
    group by prescription_item_id
  ) sold where item.id = sold.prescription_item_id;

  update public.prescriptions rx set status = case when exists (
    select 1 from public.prescription_items item where item.prescription_id = rx.id
      and item.dispensed_qty < item.prescribed_qty::bigint * (1 + item.refills_allowed::bigint)
  ) then 'partially_dispensed' else 'dispensed' end
  where exists (select 1 from public.sale_items sold join public.prescription_items item
    on item.id = sold.prescription_item_id where sold.sale_id = v_sale.id and item.prescription_id = rx.id);

  insert into public.payments (sale_id, branch_id, shift_id, method, amount, tendered, reference_no)
  select v_sale.id, v_branch, v_shift, payment.method, payment.amount, payment.tendered,
    nullif(btrim(payment.reference_no), '')
  from jsonb_to_recordset(v_payments) as payment(method text, amount numeric, tendered numeric, reference_no text);
  return public._checkout_result(v_sale, false);
end $$;

-- Block prescription reversals until the next migration can reverse prescription and register entries.
do $$
begin
  if to_regprocedure('public._void_sale_phase3(uuid,text,uuid,text)') is null then
    alter function public.void_sale(uuid,text,uuid,text) rename to _void_sale_phase3;
  end if;
  if to_regprocedure('public._refund_sale_phase3(uuid,jsonb,text,text,uuid,text)') is null then
    alter function public.refund_sale(uuid,jsonb,text,text,uuid,text) rename to _refund_sale_phase3;
  end if;
end $$;

create or replace function public.void_sale(
  p_sale_id uuid,p_reason text,p_approver_id uuid default null,p_approver_pin text default null
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_sale public.sales := public._reversal_sale(p_sale_id);
begin
  if exists (select 1 from public.sale_items where sale_id = v_sale.id and prescription_item_id is not null) then
    raise exception 'rx_void_unavailable';
  end if;
  return public._void_sale_phase3(p_sale_id,p_reason,p_approver_id,p_approver_pin);
end $$;

create or replace function public.refund_sale(
  p_sale_id uuid,p_items jsonb,p_reason text,p_method text,
  p_approver_id uuid default null,p_approver_pin text default null
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_sale public.sales := public._reversal_sale(p_sale_id);
begin
  if exists (select 1 from public.sale_items where sale_id = v_sale.id and prescription_item_id is not null) then
    raise exception 'rx_refund_not_allowed';
  end if;
  return public._refund_sale_phase3(p_sale_id,p_items,p_reason,p_method,p_approver_id,p_approver_pin);
end $$;

revoke all on function public._void_sale_phase3(uuid,text,uuid,text),
  public._refund_sale_phase3(uuid,jsonb,text,text,uuid,text),
  public.void_sale(uuid,text,uuid,text),public.refund_sale(uuid,jsonb,text,text,uuid,text),
  public._price_cart(uuid,text,jsonb),public._checkout_result(public.sales,boolean),
  public.checkout_sale(jsonb,uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.void_sale(uuid,text,uuid,text),
  public.refund_sale(uuid,jsonb,text,text,uuid,text),public.checkout_sale(jsonb,uuid,uuid,uuid) to authenticated;

commit;
