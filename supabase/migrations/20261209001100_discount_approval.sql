begin;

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
    for v_batch in
      select batch.id, batch.cost_price, level.quantity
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
      v_reserved := jsonb_set(v_reserved, array[v_batch.id::text], to_jsonb(v_used + v_taken));
      v_before := v_allocated::numeric / v_line.base_qty;
      v_after := (v_allocated + v_taken)::numeric / v_line.base_qty;
      v_manual := round(v_line.manual_discount_amount * v_after, 2) - round(v_line.manual_discount_amount * v_before, 2);
      v_statutory := round(v_line.statutory_discount_amount * v_after, 2) - round(v_line.statutory_discount_amount * v_before, 2);
      v_allocations := v_allocations || jsonb_build_array(v_line.value || jsonb_build_object(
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

  -- Allocate the receipt number only after stock and payments are validated.
  insert into public.sales (
    branch_id, register_id, shift_id, cashier_id, receipt_no, subtotal, vat_exemption_amount,
    discount_total, vatable_sales, vat_exempt_sales, zero_rated_sales, vat_amount,
    grand_total, amount_paid, change_due, idempotency_key, notes
  ) values (
    v_branch, p_register_id, v_shift, v_user, public.next_document_no(v_branch, 'RCPT', 'R'),
    v_totals.subtotal, v_totals.vat_exemption_amount, v_totals.discount_total, v_totals.vatable_sales,
    v_totals.vat_exempt_sales, v_totals.zero_rated_sales, v_totals.vat_amount,
    v_totals.grand_total, v_applied + v_change, v_change, p_idempotency_key, nullif(btrim(p_payload ->> 'notes'), '')
  ) returning * into v_sale;

  for v_allocation in select value from jsonb_array_elements(v_allocations) loop
    insert into public.sale_items (
      sale_id, branch_id, product_id, batch_id, unit_id, unit_name, conversion_factor, qty, base_qty,
      unit_price, line_gross, vat_exemption_amount, discount_amount, vat_amount,
      line_total, vat_type, cost_snapshot, product_name_snapshot
    )
    select v_sale.id, v_branch, item.product_id, item.batch_id, item.unit_id, item.unit_name,
      item.conversion_factor, item.qty, item.base_qty, item.unit_price, item.line_gross,
      item.vat_exemption_amount, item.discount_amount, item.vat_amount, item.line_total,
      item.vat_type, item.cost_snapshot, item.product_name
    from jsonb_to_record(v_allocation) as item(
      product_id uuid, batch_id uuid, unit_id uuid, unit_name text, conversion_factor integer,
      qty integer, base_qty integer, unit_price numeric, line_gross numeric,
      vat_exemption_amount numeric, discount_amount numeric, vat_amount numeric, line_total numeric,
      vat_type text, cost_snapshot numeric, product_name text
    ) returning id into v_sale_item;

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
      'sale', -(v_allocation ->> 'base_qty')::integer, 'sale', v_sale.id, v_user);
  end loop;

  insert into public.payments (sale_id, branch_id, shift_id, method, amount, tendered, reference_no)
  select v_sale.id, v_branch, v_shift, payment.method, payment.amount, payment.tendered,
    nullif(btrim(payment.reference_no), '')
  from jsonb_to_recordset(v_payments) as payment(method text, amount numeric, tendered numeric, reference_no text);
  return public._checkout_result(v_sale, false);
end $$;

revoke all on function public.checkout_sale(jsonb, uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.checkout_sale(jsonb, uuid, uuid, uuid) to authenticated;

commit;
