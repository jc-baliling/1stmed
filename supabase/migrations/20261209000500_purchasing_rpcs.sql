begin;

create or replace function public._purchasing_branch(p_branch uuid)
returns uuid
language plpgsql stable
set search_path = ''
as $$
declare
  v_role text := public.require_stock_role();
  v_branch uuid := case when v_role = 'owner' then p_branch else public.jwt_branch() end;
begin
  if not exists (select 1 from public.branches where id = v_branch and is_active) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return v_branch;
end $$;

create or replace function public.save_purchase_order(p_po_id uuid, p_order jsonb)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_role text := public.require_stock_role();
  v_branch uuid;
  v_order public.purchase_orders;
  v_supplier uuid := (p_order ->> 'supplier_id')::uuid;
  v_items jsonb := p_order -> 'items';
  v_subtotal numeric;
begin
  if p_po_id is null then
    v_branch := public._purchasing_branch((p_order ->> 'branch_id')::uuid);
  else
    select * into v_order from public.purchase_orders where id = p_po_id
      and (v_role = 'owner' or branch_id = public.jwt_branch()) for update;
    if not found then raise exception 'forbidden' using errcode = '42501'; end if;
    if v_order.status <> 'draft' then raise exception 'invalid_purchase_order_status'; end if;
    v_branch := public._purchasing_branch(v_order.branch_id);
  end if;

  if not exists (select 1 from public.suppliers where id = v_supplier and is_active and deleted_at is null) then
    raise exception 'invalid_supplier' using errcode = '22023';
  end if;
  if jsonb_typeof(v_items) is distinct from 'array' or v_items = '[]'::jsonb then
    raise exception 'invalid_purchase_order_items' using errcode = '22023';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(v_items) as item(product_id uuid, ordered_qty integer, unit_cost numeric)
    left join public.products product on product.id = item.product_id and product.is_active and product.deleted_at is null
    where product.id is null or item.ordered_qty is null or item.ordered_qty <= 0
      or item.unit_cost is null or item.unit_cost not between 0 and 9999999999.99
      or item.unit_cost <> round(item.unit_cost, 2)
  ) or exists (
    select 1 from jsonb_to_recordset(v_items) as item(product_id uuid)
    group by item.product_id having count(*) > 1
  ) then
    raise exception 'invalid_purchase_order_items' using errcode = '22023';
  end if;

  select sum(item.ordered_qty * item.unit_cost) into v_subtotal
  from jsonb_to_recordset(v_items) as item(ordered_qty integer, unit_cost numeric);
  if p_po_id is null then
    insert into public.purchase_orders (branch_id, po_no, supplier_id, expected_date, notes, subtotal, created_by)
    values (v_branch, public.next_document_no(v_branch, 'PO', 'PO'), v_supplier,
      (p_order ->> 'expected_date')::date, nullif(btrim(p_order ->> 'notes'), ''), v_subtotal, auth.uid())
    returning id into p_po_id;
  else
    update public.purchase_orders set supplier_id = v_supplier, expected_date = (p_order ->> 'expected_date')::date,
      notes = nullif(btrim(p_order ->> 'notes'), ''), subtotal = v_subtotal where id = p_po_id;
    delete from public.purchase_order_items where po_id = p_po_id;
  end if;

  insert into public.purchase_order_items (po_id, product_id, ordered_qty, unit_cost)
  select p_po_id, item.product_id, item.ordered_qty, item.unit_cost
  from jsonb_to_recordset(v_items) as item(product_id uuid, ordered_qty integer, unit_cost numeric);
  return p_po_id;
end $$;

create or replace function public.send_purchase_order(p_po_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_role text := public.require_stock_role();
begin
  update public.purchase_orders set status = 'sent'
  where id = p_po_id and status = 'draft' and (v_role = 'owner' or branch_id = public.jwt_branch());
  if not found then raise exception 'purchase_order_unavailable'; end if;
end $$;

create or replace function public.cancel_purchase_order(p_po_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_role text := public.require_stock_role();
begin
  update public.purchase_orders set status = 'cancelled'
  where id = p_po_id and status in ('draft', 'sent') and (v_role = 'owner' or branch_id = public.jwt_branch());
  if not found then raise exception 'purchase_order_unavailable'; end if;
end $$;

create or replace function public.receive_goods(p_receipt jsonb)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_role text := public.require_stock_role();
  v_branch uuid := public._purchasing_branch((p_receipt ->> 'branch_id')::uuid);
  v_supplier uuid := (p_receipt ->> 'supplier_id')::uuid;
  v_po uuid := (p_receipt ->> 'purchase_order_id')::uuid;
  v_invoice text := nullif(btrim(p_receipt ->> 'supplier_invoice_no'), '');
  v_notes text := nullif(btrim(p_receipt ->> 'notes'), '');
  v_override boolean := coalesce((p_receipt ->> 'override_shelf_life')::boolean, false);
  v_reason text := nullif(btrim(p_receipt ->> 'override_reason'), '');
  v_items jsonb := p_receipt -> 'items';
  v_min_expiry date;
  v_total numeric;
  v_receipt_id uuid;
  v_batch_id uuid;
  v_batch_expiry date;
  v_on_hand bigint;
  v_old_cost numeric;
  v_item record;
begin
  if not exists (select 1 from public.suppliers where id = v_supplier and is_active and deleted_at is null) then
    raise exception 'invalid_supplier' using errcode = '22023';
  end if;
  if jsonb_typeof(v_items) is distinct from 'array' or v_items = '[]'::jsonb then
    raise exception 'invalid_receipt_items' using errcode = '22023';
  end if;
  if v_override then
    if v_role not in ('manager', 'owner') then raise exception 'approval_required'; end if;
    if v_reason is null then raise exception 'reason_required'; end if;
    v_notes := concat_ws(E'\n', v_notes, 'Shelf-life override: ' || v_reason);
  end if;
  select (now() at time zone timezone)::date
    + (public.get_setting('min_shelf_life_days', v_branch, '90') #>> '{}')::integer
  into v_min_expiry from public.branches where id = v_branch;

  if exists (
    select 1 from jsonb_to_recordset(v_items) as item(product_id uuid, batch_no text, expiry_date date, qty integer, unit_cost numeric)
    where item.product_id is null or nullif(btrim(item.batch_no), '') is null or item.expiry_date is null
      or not isfinite(item.expiry_date) or item.qty is null or item.qty <= 0 or item.unit_cost is null
      or item.unit_cost not between 0 and 9999999999.99 or item.unit_cost <> round(item.unit_cost, 2)
  ) then
    raise exception 'invalid_receipt_items' using errcode = '22023';
  end if;
  if not v_override and exists (
    select 1 from jsonb_to_recordset(v_items) as item(expiry_date date) where item.expiry_date < v_min_expiry
  ) then
    raise exception 'minimum_shelf_life';
  end if;

  if v_po is not null then
    perform 1 from public.purchase_orders where id = v_po and branch_id = v_branch
      and supplier_id = v_supplier and status in ('sent', 'partial') for update;
    if not found then raise exception 'purchase_order_unavailable'; end if;
    if exists (
      select 1 from jsonb_to_recordset(v_items) as item(product_id uuid)
      where not exists (select 1 from public.purchase_order_items line where line.po_id = v_po and line.product_id = item.product_id)
    ) then
      raise exception 'product_not_on_purchase_order';
    end if;
    if v_role = 'inventory_clerk' and exists (
      select 1 from public.purchase_order_items line
      join (
        select item.product_id, sum(item.qty) as qty
        from jsonb_to_recordset(v_items) as item(product_id uuid, qty integer) group by item.product_id
      ) receipt on receipt.product_id = line.product_id
      where line.po_id = v_po and line.received_qty + receipt.qty > line.ordered_qty * 1.10
    ) then
      raise exception 'approval_required';
    end if;
  end if;

  -- Lock products in ID order before computing costs or creating batches.
  perform 1 from public.products product
  where product.id in (select item.product_id from jsonb_to_recordset(v_items) as item(product_id uuid))
  order by product.id for no key update;
  if exists (
    select 1 from jsonb_to_recordset(v_items) as item(product_id uuid)
    where not exists (select 1 from public.products product where product.id = item.product_id
      and product.is_active and product.deleted_at is null)
  ) then
    raise exception 'invalid_receipt_items' using errcode = '22023';
  end if;

  select sum(item.qty * item.unit_cost) into v_total
  from jsonb_to_recordset(v_items) as item(qty integer, unit_cost numeric);
  insert into public.goods_receipts (
    branch_id, receipt_no, supplier_id, purchase_order_id, supplier_invoice_no, received_by, notes, total_cost
  ) values (v_branch, public.next_document_no(v_branch, 'GR', 'GR'), v_supplier, v_po,
    v_invoice, auth.uid(), v_notes, v_total)
  returning id into v_receipt_id;

  for v_item in
    select item.product_id, btrim(item.batch_no) as batch_no, item.expiry_date, item.qty, item.unit_cost
    from jsonb_to_recordset(v_items) as item(product_id uuid, batch_no text, expiry_date date, qty integer, unit_cost numeric)
    order by item.product_id, btrim(item.batch_no), item.expiry_date, item.unit_cost, item.qty
  loop
    insert into public.batches (branch_id, product_id, batch_no, expiry_date, cost_price, supplier_id)
    values (v_branch, v_item.product_id, v_item.batch_no, v_item.expiry_date, v_item.unit_cost, v_supplier)
    on conflict (branch_id, product_id, batch_no) do nothing;
    select id, expiry_date into v_batch_id, v_batch_expiry from public.batches
    where branch_id = v_branch and product_id = v_item.product_id and batch_no = v_item.batch_no
    for update;
    if v_batch_expiry <> v_item.expiry_date then raise exception 'batch_expiry_mismatch'; end if;

    insert into public.goods_receipt_items (
      receipt_id, branch_id, product_id, batch_id, batch_no, expiry_date, qty, unit_cost
    ) values (v_receipt_id, v_branch, v_item.product_id, v_batch_id,
      v_item.batch_no, v_item.expiry_date, v_item.qty, v_item.unit_cost);
    insert into public.stock_movements (branch_id, product_id, batch_id, type, quantity, reference_type, reference_id, user_id)
    values (v_branch, v_item.product_id, v_batch_id, 'purchase', v_item.qty, 'goods_receipt', v_receipt_id, auth.uid());
  end loop;

  -- Round once per product using the branch quantity before this receipt.
  for v_item in
    select item.product_id, sum(item.qty) as qty, sum(item.qty * item.unit_cost) as cost
    from jsonb_to_recordset(v_items) as item(product_id uuid, qty integer, unit_cost numeric) group by item.product_id
  loop
    select coalesce(sum(quantity), 0) - v_item.qty into v_on_hand
    from public.stock_levels where branch_id = v_branch and product_id = v_item.product_id;
    select cost_price into v_old_cost from public.products where id = v_item.product_id;
    update public.products set cost_price = round((v_on_hand * v_old_cost + v_item.cost) / (v_on_hand + v_item.qty), 2)
    where id = v_item.product_id;
  end loop;

  if v_po is not null then
    update public.purchase_order_items line set received_qty = line.received_qty + received.qty
    from (
      select item.product_id, sum(item.qty) as qty
      from jsonb_to_recordset(v_items) as item(product_id uuid, qty integer) group by item.product_id
    ) received where line.po_id = v_po and line.product_id = received.product_id;
    update public.purchase_orders set status = case when exists (
      select 1 from public.purchase_order_items where po_id = v_po and received_qty < ordered_qty
    ) then 'partial' else 'received' end where id = v_po;
  end if;
  if v_invoice is not null then
    insert into public.supplier_invoices (branch_id, supplier_id, goods_receipt_id, invoice_no, amount, due_date)
    values (v_branch, v_supplier, v_receipt_id, v_invoice, v_total, (p_receipt ->> 'invoice_due_date')::date);
  end if;
  return v_receipt_id;
end $$;

revoke all on function public._purchasing_branch(uuid) from public, anon, authenticated;
revoke all on function public.save_purchase_order(uuid, jsonb), public.send_purchase_order(uuid),
  public.cancel_purchase_order(uuid), public.receive_goods(jsonb) from public, anon, authenticated;
grant execute on function public.save_purchase_order(uuid, jsonb), public.send_purchase_order(uuid),
  public.cancel_purchase_order(uuid), public.receive_goods(jsonb) to authenticated;

commit;
