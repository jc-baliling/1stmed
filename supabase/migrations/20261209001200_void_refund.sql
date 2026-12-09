begin;

create or replace function public._reversal_sale(p_sale_id uuid)
returns public.sales
language plpgsql stable
set search_path = ''
as $$
declare
  v_role text := coalesce(public.jwt_role(), '');
  v_sale public.sales;
begin
  if auth.uid() is null or v_role not in ('cashier','pharmacist','manager','owner') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into v_sale from public.sales where id = p_sale_id and (
    v_role = 'owner' or (
      branch_id = public.jwt_branch()
      and (v_role in ('pharmacist','manager') or cashier_id = auth.uid())
    )
  );
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  return v_sale;
end $$;

create or replace function public._reversal_approver(p_branch uuid, p_approver_id uuid, p_approver_pin text)
returns uuid
language plpgsql
set search_path = ''
as $$
begin
  if public.jwt_role() in ('manager','owner') then return auth.uid(); end if;
  if p_approver_id is null or coalesce(p_approver_pin, '') = '' then
    raise exception 'approval_required';
  end if;
  if public._verify_manager_pin(p_approver_id, p_approver_pin, p_branch, false) is not null then
    return p_approver_id;
  end if;
  return null;
end $$;

create or replace function public.void_sale(
  p_sale_id uuid, p_reason text, p_approver_id uuid default null, p_approver_pin text default null
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_sale public.sales := public._reversal_sale(p_sale_id);
  v_shift_status text;
  v_approved_by uuid;
  v_reason text := nullif(btrim(p_reason), '');
begin
  if v_reason is null then raise exception 'reason_required'; end if;
  select status into v_shift_status from public.shifts where id = v_sale.shift_id for update;
  select * into v_sale from public.sales where id = p_sale_id for update;
  if v_sale.status = 'voided' then raise exception 'already_voided'; end if;
  if v_sale.status <> 'completed' then raise exception 'sale_not_voidable'; end if;
  if v_shift_status <> 'open'
    and public.get_setting('void_requires_open_shift', v_sale.branch_id, 'true') = 'true'::jsonb then
    raise exception 'shift_closed';
  end if;
  v_approved_by := public._reversal_approver(v_sale.branch_id, p_approver_id, p_approver_pin);
  if v_approved_by is null then
    return jsonb_build_object('ok', false, 'error', 'approval_required');
  end if;

  perform 1 from public.stock_levels level join public.batches batch on batch.id = level.batch_id
  where level.branch_id = v_sale.branch_id and exists (
    select 1 from public.sale_items item where item.sale_id = v_sale.id and item.batch_id = level.batch_id
  )
  order by batch.product_id, batch.expiry_date, batch.id for update of level;

  insert into public.stock_movements (branch_id, product_id, batch_id, type, quantity, reference_type, reference_id, user_id, notes)
  select v_sale.branch_id, item.product_id, item.batch_id, 'return', item.base_qty, 'void', v_sale.id, auth.uid(), v_reason
  from public.sale_items item where item.sale_id = v_sale.id;
  update public.sales set status = 'voided', voided_at = clock_timestamp(), voided_by = auth.uid(),
    void_reason = v_reason, approved_by = v_approved_by where id = v_sale.id;
  return jsonb_build_object('sale_id', v_sale.id, 'receipt_no', v_sale.receipt_no, 'status', 'voided');
end $$;

create or replace function public.refund_sale(
  p_sale_id uuid, p_items jsonb, p_reason text, p_method text,
  p_approver_id uuid default null, p_approver_pin text default null
) returns jsonb
language plpgsql security definer
set search_path = ''
as $$
declare
  v_sale public.sales := public._reversal_sale(p_sale_id);
  v_shift uuid;
  v_today date;
  v_sale_date date;
  v_window integer;
  v_reason text := nullif(btrim(p_reason), '');
  v_approved_by uuid;
  v_request record;
  v_item record;
  v_batch_item jsonb;
  v_lines jsonb := '[]';
  v_already_qty bigint;
  v_already_amount numeric;
  v_base_qty bigint;
  v_record_qty integer;
  v_amount numeric;
  v_total numeric := 0;
  v_refund public.refunds;
  v_status text;
begin
  if v_reason is null then raise exception 'reason_required'; end if;
  if coalesce(p_method, '') not in ('cash','card','gcash','maya','bank_transfer')
    or jsonb_typeof(p_items) is distinct from 'array' or p_items = '[]'::jsonb then
    raise exception 'invalid_refund' using errcode = '22023';
  end if;

  select id into v_shift from public.shifts
  where branch_id = v_sale.branch_id and cashier_id = auth.uid() and status = 'open' for update;
  if not found then raise exception 'shift_required'; end if;
  select * into v_sale from public.sales where id = p_sale_id for update;
  if v_sale.status = 'refunded' then raise exception 'refund_exceeds_sold'; end if;
  if v_sale.status not in ('completed','partially_refunded') then raise exception 'sale_not_refundable'; end if;
  select (now() at time zone branch.timezone)::date, (v_sale.completed_at at time zone branch.timezone)::date
    into v_today, v_sale_date from public.branches branch where branch.id = v_sale.branch_id;
  v_window := (public.get_setting('refund_window_days', v_sale.branch_id, '7') #>> '{}')::integer;
  if v_today > v_sale_date + v_window then raise exception 'refund_window_expired'; end if;

  if exists (
    select 1 from jsonb_to_recordset(p_items) as request(sale_item_id uuid)
    group by request.sale_item_id having count(*) > 1
  ) then raise exception 'invalid_refund' using errcode = '22023'; end if;
  for v_request in
    select * from jsonb_to_recordset(p_items) as request(sale_item_id uuid, qty integer, base_qty integer)
  loop
    if (v_request.qty is null) = (v_request.base_qty is null)
      or coalesce(v_request.qty, v_request.base_qty) <= 0 then
      raise exception 'invalid_refund' using errcode = '22023';
    end if;
    select item.*, product.rx_class, product.is_cold_chain, batch.expiry_date into v_item
    from public.sale_items item
    join public.products product on product.id = item.product_id
    join public.batches batch on batch.id = item.batch_id
    where item.id = v_request.sale_item_id and item.sale_id = v_sale.id;
    if not found then raise exception 'refund_exceeds_sold'; end if;

    select coalesce(sum(base_qty), 0), coalesce(sum(amount), 0)
    into v_already_qty, v_already_amount from public.refund_items where sale_item_id = v_item.id;
    -- An allocation can hold a fraction of a sold package. Such allocations
    -- can be refunded in base units without rounding the restored stock.
    v_base_qty := coalesce(v_request.base_qty::bigint, v_request.qty::bigint * v_item.conversion_factor);
    if v_base_qty + v_already_qty > v_item.base_qty then raise exception 'refund_exceeds_sold'; end if;
    v_record_qty := coalesce(v_request.qty,
      least(v_item.qty, (v_already_qty + v_base_qty) / v_item.conversion_factor)::int
        - least(v_item.qty, v_already_qty / v_item.conversion_factor)::int);
    v_amount := case
      when v_base_qty + v_already_qty = v_item.base_qty then v_item.line_total - v_already_amount
      else least(round(v_item.line_total * v_base_qty / v_item.base_qty, 2), v_item.line_total - v_already_amount)
    end;
    v_total := v_total + v_amount;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'sale_item_id', v_item.id, 'product_id', v_item.product_id, 'batch_id', v_item.batch_id,
      'qty', v_record_qty, 'base_qty', v_base_qty, 'amount', v_amount,
      'restocked', v_item.rx_class = 'otc' and not v_item.is_cold_chain and v_item.expiry_date >= v_today
    ));
  end loop;

  v_approved_by := public._reversal_approver(v_sale.branch_id, p_approver_id, p_approver_pin);
  if v_approved_by is null then
    return jsonb_build_object('ok', false, 'error', 'approval_required');
  end if;

  perform 1 from public.stock_levels level join public.batches batch on batch.id = level.batch_id
  where level.branch_id = v_sale.branch_id and exists (
    select 1 from jsonb_to_recordset(v_lines) as line(batch_id uuid, restocked boolean)
    where line.batch_id = level.batch_id and line.restocked
  )
  order by batch.product_id, batch.expiry_date, batch.id for update of level;

  insert into public.refunds (sale_id, branch_id, shift_id, refund_no, reason, method, amount, approved_by, created_by)
  values (v_sale.id, v_sale.branch_id, v_shift, public.next_document_no(v_sale.branch_id,'RFND','RF'),
    v_reason, p_method, v_total, v_approved_by, auth.uid())
  returning * into v_refund;
  for v_batch_item in select value from jsonb_array_elements(v_lines) loop
    insert into public.refund_items (refund_id, sale_item_id, qty, base_qty, amount, restocked)
    select v_refund.id, line.sale_item_id, line.qty, line.base_qty, line.amount, line.restocked
    from jsonb_to_record(v_batch_item) as line(sale_item_id uuid, qty int, base_qty int, amount numeric, restocked boolean);
    if (v_batch_item ->> 'restocked')::boolean then
      insert into public.stock_movements (branch_id, product_id, batch_id, type, quantity, reference_type, reference_id, user_id, notes)
      values (v_sale.branch_id, (v_batch_item ->> 'product_id')::uuid, (v_batch_item ->> 'batch_id')::uuid,
        'return', (v_batch_item ->> 'base_qty')::int, 'refund', v_refund.id, auth.uid(), v_reason);
    end if;
  end loop;

  select case when exists (
    select 1 from public.sale_items item where item.sale_id = v_sale.id
      and item.base_qty > (select coalesce(sum(returned.base_qty), 0) from public.refund_items returned where returned.sale_item_id = item.id)
  ) then 'partially_refunded' else 'refunded' end into v_status;
  update public.sales set status = v_status where id = v_sale.id;
  return jsonb_build_object('sale_id', v_sale.id, 'refund_id', v_refund.id,
    'refund_no', v_refund.refund_no, 'amount', v_total, 'status', v_status);
end $$;

revoke all on function public._reversal_sale(uuid), public._reversal_approver(uuid, uuid, text),
  public.void_sale(uuid, text, uuid, text), public.refund_sale(uuid, jsonb, text, text, uuid, text)
from public, anon, authenticated;
grant execute on function public.void_sale(uuid, text, uuid, text),
  public.refund_sale(uuid, jsonb, text, text, uuid, text) to authenticated;

commit;
