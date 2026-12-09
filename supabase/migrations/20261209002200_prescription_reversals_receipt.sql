begin;

alter table public.dispensing_logs
  add column if not exists event_type text not null default 'dispense' check (event_type in ('dispense','void')),
  add column if not exists event_note text,
  add column if not exists pharmacist_name_snapshot text,
  add column if not exists pharmacist_prc_snapshot text;

create or replace function public._snapshot_dispensing_pharmacist()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.pharmacist_id is not null and (new.pharmacist_name_snapshot is null or new.pharmacist_prc_snapshot is null) then
    select coalesce(new.pharmacist_name_snapshot,profile.full_name),
      coalesce(new.pharmacist_prc_snapshot,profile.prc_license_no)
    into new.pharmacist_name_snapshot,new.pharmacist_prc_snapshot
    from public.profiles profile where profile.id = new.pharmacist_id;
  end if;
  return new;
end $$;
revoke all on function public._snapshot_dispensing_pharmacist() from public,anon,authenticated;

drop trigger if exists snapshot_dispensing_pharmacist on public.dispensing_logs;
create trigger snapshot_dispensing_pharmacist before insert on public.dispensing_logs
for each row execute function public._snapshot_dispensing_pharmacist();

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
  v_has_rx boolean;
  v_today date;
  v_item record;
  v_movement uuid;
  v_snapshot jsonb;
  v_reason text := nullif(btrim(p_reason), '');
begin
  if v_reason is null then raise exception 'reason_required'; end if;
  select status into v_shift_status from public.shifts where id = v_sale.shift_id for update;
  select * into v_sale from public.sales where id = p_sale_id for update;
  if v_sale.status = 'voided' then raise exception 'already_voided'; end if;
  if v_sale.status <> 'completed' then raise exception 'sale_not_voidable'; end if;
  select exists (select 1 from public.sale_items where sale_id = v_sale.id and prescription_item_id is not null)
  into v_has_rx;
  if v_shift_status <> 'open' and (
    v_has_rx or public.get_setting('void_requires_open_shift',v_sale.branch_id,'true') = 'true'::jsonb
  ) then
    raise exception 'shift_closed';
  end if;
  v_approved_by := public._reversal_approver(v_sale.branch_id, p_approver_id, p_approver_pin);
  if v_approved_by is null then
    return jsonb_build_object('ok', false, 'error', 'approval_required');
  end if;

  if v_has_rx then
    perform 1 from public.prescription_items item where exists (
      select 1 from public.sale_items sold where sold.sale_id = v_sale.id and sold.prescription_item_id = item.id
    ) order by item.id for update of item;
    perform 1 from public.prescriptions rx where exists (
      select 1 from public.sale_items sold join public.prescription_items item on item.id = sold.prescription_item_id
      where sold.sale_id = v_sale.id and item.prescription_id = rx.id
    ) order by rx.id for update of rx;
  end if;

  perform 1 from public.stock_levels level join public.batches batch on batch.id = level.batch_id
  where level.branch_id = v_sale.branch_id and exists (
    select 1 from public.sale_items item where item.sale_id = v_sale.id and item.batch_id = level.batch_id
  )
  order by batch.product_id, batch.expiry_date, batch.id for update of level;

  perform 1 from public.controlled_balances balance
  where balance.branch_id = v_sale.branch_id and exists (
    select 1 from public.sale_items item where item.sale_id = v_sale.id
      and item.rx_class_snapshot = 'controlled' and item.product_id = balance.product_id
  ) order by balance.product_id for update of balance;

  for v_item in select * from public.sale_items where sale_id = v_sale.id order by product_id,batch_id,id loop
    insert into public.stock_movements(branch_id,product_id,batch_id,type,quantity,reference_type,reference_id,user_id,notes)
    values (v_sale.branch_id,v_item.product_id,v_item.batch_id,'return',v_item.base_qty,'void',v_sale.id,auth.uid(),v_reason)
    returning id into v_movement;
    if v_item.rx_class_snapshot = 'controlled' then
      select to_jsonb(entry) into strict v_snapshot from public.controlled_drug_register entry
      where entry.sale_item_id = v_item.id and entry.entry_type = 'dispense';
      perform public._register_controlled(v_sale.branch_id,v_item.product_id,v_item.batch_id,'dispense_reversal',
        v_item.base_qty,v_movement,v_item.id,v_snapshot || jsonb_build_object('notes',v_reason));
    end if;
  end loop;
  if v_has_rx then
    update public.prescription_items item set dispensed_qty = item.dispensed_qty - sold.quantity
    from (
      select prescription_item_id,sum(base_qty) as quantity from public.sale_items
      where sale_id = v_sale.id and prescription_item_id is not null group by prescription_item_id
    ) sold where item.id = sold.prescription_item_id;
    select (now() at time zone timezone)::date into v_today from public.branches where id = v_sale.branch_id;
    update public.prescriptions rx set status = case
      when rx.valid_until < v_today then 'expired'
      when not exists (select 1 from public.prescription_items item where item.prescription_id = rx.id and item.dispensed_qty > 0)
        then 'verified'
      when exists (select 1 from public.prescription_items item where item.prescription_id = rx.id
        and item.dispensed_qty < item.prescribed_qty::bigint * (1 + item.refills_allowed::bigint))
        then 'partially_dispensed'
      else 'dispensed'
    end where exists (select 1 from public.sale_items sold join public.prescription_items item on item.id = sold.prescription_item_id
      where sold.sale_id = v_sale.id and item.prescription_id = rx.id);
  end if;
  insert into public.dispensing_logs(sale_item_id,prescription_item_id,pharmacist_id,counseling_done,
    acknowledged_by,event_type,event_note,pharmacist_name_snapshot,pharmacist_prc_snapshot)
  select log.sale_item_id,log.prescription_item_id,log.pharmacist_id,log.counseling_done,auth.uid(),
    'void','Sale voided',log.pharmacist_name_snapshot,log.pharmacist_prc_snapshot
  from public.dispensing_logs log join public.sale_items item on item.id = log.sale_item_id
  where item.sale_id = v_sale.id and log.event_type = 'dispense';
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
  if public.get_setting('allow_rx_refund',v_sale.branch_id,'false') is distinct from 'true'::jsonb
    and exists (select 1 from public.sale_items where sale_id = v_sale.id and prescription_item_id is not null) then
    raise exception 'rx_refund_not_allowed';
  end if;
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
      'restocked', v_item.rx_class = 'otc' and v_item.rx_class_snapshot = 'otc'
        and v_item.prescription_item_id is null and not v_item.is_cold_chain and v_item.expiry_date >= v_today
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

create or replace function public.get_receipt(p_sale_id uuid)
returns jsonb
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v_sale public.sales := public._reversal_sale(p_sale_id);
  v_receipt jsonb;
begin
  select public._checkout_result(v_sale, false) || jsonb_build_object(
    'status', v_sale.status, 'completed_at', v_sale.completed_at, 'amount_paid', v_sale.amount_paid,
    'branch', jsonb_build_object(
      'name', branch.name, 'address', branch.address, 'phone', branch.phone,
      'tax_id', branch.tax_id, 'license_no', branch.license_no, 'timezone', branch.timezone
    ),
    'register', jsonb_build_object('name', register.name, 'config', register.config),
    'cashier_name', cashier.full_name,
    'header_lines', public.get_setting('receipt_header_lines', branch.id, '[]'),
    'footer', public.get_setting('receipt_footer', branch.id, '"Thank you!"'),
    'legal_text', public.get_setting('receipt_legal_text', branch.id, '""'),
    'lines', coalesce((select jsonb_agg((to_jsonb(item) - array['prescription_item_id','cost_snapshot']) ||
      jsonb_strip_nulls(jsonb_build_object('rx_no',rx.rx_no,'pharmacist_name',dispensing.pharmacist_name,
        'pharmacist_prc_no',dispensing.pharmacist_prc_no)) order by item.created_at,item.id)
      from public.sale_items item
      left join public.prescription_items written on written.id = item.prescription_item_id
      left join public.prescriptions rx on rx.id = written.prescription_id
      left join lateral (
        select coalesce(log.pharmacist_name_snapshot,profile.full_name) as pharmacist_name,
          coalesce(log.pharmacist_prc_snapshot,profile.prc_license_no) as pharmacist_prc_no
        from public.dispensing_logs log join public.sale_items logged on logged.id = log.sale_item_id
        join public.profiles profile on profile.id = log.pharmacist_id
        where logged.sale_id = item.sale_id and log.event_type = 'dispense'
          and (logged.id = item.id or logged.cart_line_index = item.cart_line_index)
        order by log.created_at,log.id limit 1
      ) dispensing on true
      where item.sale_id = v_sale.id), '[]'),
    'discounts', coalesce((select jsonb_agg(to_jsonb(discount) - 'id_no' order by discount.created_at, discount.id)
      from public.sale_discounts discount where discount.sale_id = v_sale.id), '[]'),
    'payments', coalesce((select jsonb_agg(to_jsonb(payment) order by payment.created_at, payment.id)
      from public.payments payment where payment.sale_id = v_sale.id), '[]'),
    'refunds', coalesce((select jsonb_agg(to_jsonb(refund) || jsonb_build_object('items', coalesce((
      select jsonb_agg(to_jsonb(item) order by item.id) from public.refund_items item where item.refund_id = refund.id
    ), '[]')) order by refund.created_at, refund.id)
      from public.refunds refund where refund.sale_id = v_sale.id), '[]')
  ) into v_receipt
  from public.branches branch
  join public.registers register on register.id = v_sale.register_id and register.branch_id = branch.id
  join public.profiles cashier on cashier.id = v_sale.cashier_id
  where branch.id = v_sale.branch_id;
  return v_receipt;
end $$;

revoke all on function public.void_sale(uuid,text,uuid,text),public.refund_sale(uuid,jsonb,text,text,uuid,text),
  public.get_receipt(uuid) from public,anon,authenticated;
grant execute on function public.void_sale(uuid,text,uuid,text),public.refund_sale(uuid,jsonb,text,text,uuid,text),
  public.get_receipt(uuid) to authenticated;

commit;
