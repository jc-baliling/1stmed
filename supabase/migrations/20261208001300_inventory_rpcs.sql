create function public.get_setting(p_key text, p_branch uuid, p_default jsonb)
returns jsonb
language sql stable security invoker
set search_path = ''
as $$
  select coalesce((
    select setting.value from public.settings setting
    where setting.key = p_key and (setting.branch_id = p_branch or setting.branch_id is null)
    order by (setting.branch_id is not null) desc
    limit 1
  ), p_default);
$$;

create function public.require_stock_role(p_manager_only boolean default false)
returns text
language plpgsql stable security invoker
set search_path = ''
as $$
declare
  actor_role text := coalesce(public.jwt_role(), '');
begin
  if auth.uid() is null or actor_role not in ('inventory_clerk', 'manager', 'owner')
    or (p_manager_only and actor_role = 'inventory_clerk') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return actor_role;
end;
$$;

create function public.adjust_stock(p_batch_id uuid, p_delta integer, p_type text, p_reason text)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  actor_role text := public.require_stock_role();
  batch public.batches;
  branch_date date;
  current_qty integer;
  threshold numeric;
  movement_id uuid;
begin
  if length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'reason_required' using errcode = '22023';
  end if;
  if p_delta is null or p_delta = 0
    or coalesce(p_type, '') not in ('adjustment', 'damage', 'expiry_writeoff')
    or (p_type in ('damage', 'expiry_writeoff') and p_delta > 0) then
    raise exception 'invalid_adjustment' using errcode = '22023';
  end if;

  select b.* into batch
  from public.batches b
  join public.branches branch on branch.id = b.branch_id and branch.is_active
  where b.id = p_batch_id and (actor_role = 'owner' or b.branch_id = public.jwt_branch())
  for update of b;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  select (now() at time zone branch.timezone)::date into branch_date
  from public.branches branch where branch.id = batch.branch_id;

  select level.quantity into current_qty
  from public.stock_levels level
  where level.branch_id = batch.branch_id and level.batch_id = batch.id
  for update;
  if coalesce(current_qty, 0)::bigint + p_delta < 0 then
    raise exception 'insufficient_stock';
  end if;
  if p_delta > 0 and batch.expiry_date < branch_date then
    raise exception 'batch_expired';
  end if;
  threshold := (public.get_setting('writeoff_approval_threshold', batch.branch_id, '1000') #>> '{}')::numeric;
  if actor_role = 'inventory_clerk' and abs(p_delta::bigint) * batch.cost_price > threshold then
    raise exception 'approval_required';
  end if;

  insert into public.stock_movements (branch_id, product_id, batch_id, type, quantity, reference_type, user_id, notes)
  values (batch.branch_id, batch.product_id, batch.id, p_type, p_delta, 'adjustment', auth.uid(), btrim(p_reason))
  returning id into movement_id;
  return movement_id;
end;
$$;

create function public.create_stock_count(p_branch uuid, p_scope jsonb)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  actor_role text := public.require_stock_role();
  resolved_branch uuid := case when actor_role = 'owner' then p_branch else public.jwt_branch() end;
  scope_kind text := p_scope ->> 'kind';
  scoped_category uuid;
  product_ids uuid[];
  count_id uuid;
begin
  if not exists (select 1 from public.branches b where b.id = resolved_branch and b.is_active) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  case scope_kind
    when 'all' then null;
    when 'category' then
      scoped_category := (p_scope ->> 'category_id')::uuid;
      if scoped_category is null then raise exception 'invalid_count_scope' using errcode = '22023'; end if;
    when 'products' then
      if jsonb_typeof(p_scope -> 'product_ids') is distinct from 'array' then
        raise exception 'invalid_count_scope' using errcode = '22023';
      end if;
      select array_agg(value::uuid) into product_ids
      from jsonb_array_elements_text(p_scope -> 'product_ids');
      if product_ids is null or array_position(product_ids, null) is not null then
        raise exception 'invalid_count_scope' using errcode = '22023';
      end if;
    else raise exception 'invalid_count_scope' using errcode = '22023';
  end case;

  insert into public.stock_counts (branch_id, created_by)
  values (resolved_branch, auth.uid()) returning id into count_id;

  insert into public.stock_count_items (stock_count_id, branch_id, product_id, batch_id, system_qty)
  select count_id, level.branch_id, level.product_id, level.batch_id, level.quantity
  from public.stock_levels level
  join public.products product on product.id = level.product_id
  where level.branch_id = resolved_branch
    and (scope_kind = 'all' or product.category_id = scoped_category
      or level.product_id = any(product_ids));

  if not found then raise exception 'no_batches_to_count'; end if;
  return count_id;
end;
$$;

create function public.save_count_items(p_count_id uuid, p_items jsonb)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  actor_role text := public.require_stock_role();
  count_row public.stock_counts;
  line record;
begin
  select c.* into count_row from public.stock_counts c
  where c.id = p_count_id and (actor_role = 'owner' or c.branch_id = public.jwt_branch())
  for update;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  if count_row.status not in ('draft', 'in_progress', 'review') then
    raise exception 'count_is_closed';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'invalid_count_items' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) = 0 or exists (
    select 1 from jsonb_to_recordset(p_items) as item(batch_id uuid, counted_qty integer)
    group by item.batch_id having count(*) > 1
  ) then
    raise exception 'invalid_count_items' using errcode = '22023';
  end if;

  for line in select * from jsonb_to_recordset(p_items) as item(batch_id uuid, counted_qty integer)
  loop
    if line.counted_qty is null or line.counted_qty < 0 then
      raise exception 'invalid_count_items' using errcode = '22023';
    end if;
    update public.stock_count_items item set counted_qty = line.counted_qty
    where item.stock_count_id = p_count_id and item.batch_id = line.batch_id;
    if not found then raise exception 'invalid_count_items' using errcode = '22023'; end if;
  end loop;

  update public.stock_counts set status = case when exists (
    select 1 from public.stock_count_items item
    where item.stock_count_id = p_count_id and item.counted_qty is null
  ) then 'in_progress' else 'review' end
  where id = p_count_id;
end;
$$;

create function public.approve_stock_count(p_count_id uuid, p_force boolean default false, p_reason text default null)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  actor_role text := public.require_stock_role(true);
  count_row public.stock_counts;
  line record;
  current_qty integer;
begin
  select c.* into count_row from public.stock_counts c
  where c.id = p_count_id and (actor_role = 'owner' or c.branch_id = public.jwt_branch())
  for update;
  if not found then raise exception 'forbidden' using errcode = '42501'; end if;
  if count_row.status <> 'review' then raise exception 'count_not_ready'; end if;
  if p_force and length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'reason_required' using errcode = '22023';
  end if;

  for line in select item.* from public.stock_count_items item
    where item.stock_count_id = p_count_id order by item.batch_id
  loop
    select level.quantity into current_qty from public.stock_levels level
    where level.branch_id = line.branch_id and level.batch_id = line.batch_id
    for update;
    current_qty := coalesce(current_qty, 0);
    if current_qty <> line.system_qty and not coalesce(p_force, false) then
      raise exception 'stale_count';
    end if;

    if line.counted_qty <> current_qty then
      insert into public.stock_movements (
        branch_id, product_id, batch_id, type, quantity, reference_type, reference_id, user_id, notes
      ) values (
        line.branch_id, line.product_id, line.batch_id, 'adjustment', line.counted_qty - current_qty,
        'stock_count', p_count_id, auth.uid(), nullif(btrim(p_reason), '')
      );
    end if;
  end loop;

  update public.stock_counts
  set status = 'approved', approved_by = auth.uid(),
    notes = case when p_force then concat_ws(E'\n', notes, btrim(p_reason)) else notes end
  where id = p_count_id;
end;
$$;

create function public.transfer_stock(
  p_to_branch uuid, p_items jsonb, p_notes text, p_from_branch uuid default null
)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  actor_role text := public.require_stock_role();
  source_branch uuid := case when actor_role = 'owner' then p_from_branch else public.jwt_branch() end;
  line record;
  source_batch public.batches;
  target_batch public.batches;
  available_qty integer;
  transfer_id uuid;
begin
  if not exists (select 1 from public.branches b where b.id = source_branch and b.is_active) then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if p_to_branch = source_branch or not exists (
    select 1 from public.branches b where b.id = p_to_branch and b.is_active
  ) then
    raise exception 'invalid_destination' using errcode = '22023';
  end if;
  if jsonb_typeof(p_items) is distinct from 'array' then
    raise exception 'invalid_transfer_items' using errcode = '22023';
  end if;
  if jsonb_array_length(p_items) = 0 or exists (
    select 1 from jsonb_to_recordset(p_items) as item(batch_id uuid, quantity integer)
    group by item.batch_id
    having item.batch_id is null or count(*) > 1 or bool_or(coalesce(item.quantity, 0) <= 0)
  ) then
    raise exception 'invalid_transfer_items' using errcode = '22023';
  end if;

  -- Reciprocal transfers share a lock before either acquires stock row locks.
  perform pg_advisory_xact_lock(hashtextextended(
    'stock-transfer:' || least(source_branch, p_to_branch)::text || ':' ||
    greatest(source_branch, p_to_branch)::text, 0
  ));

  insert into public.stock_transfers (from_branch_id, to_branch_id, created_by, notes)
  values (source_branch, p_to_branch, auth.uid(), nullif(btrim(p_notes), ''))
  returning id into transfer_id;

  for line in select * from jsonb_to_recordset(p_items) as item(batch_id uuid, quantity integer)
    order by batch_id
  loop
    select b.* into source_batch from public.batches b
    where b.id = line.batch_id and b.branch_id = source_branch
    for update;
    if not found then raise exception 'forbidden' using errcode = '42501'; end if;

    select level.quantity into available_qty from public.stock_levels level
    where level.batch_id = source_batch.id and level.branch_id = source_branch
    for update;
    if coalesce(available_qty, 0) < line.quantity then raise exception 'insufficient_stock'; end if;

    insert into public.batches (branch_id, product_id, batch_no, expiry_date, cost_price, supplier_id)
    values (p_to_branch, source_batch.product_id, source_batch.batch_no, source_batch.expiry_date,
      source_batch.cost_price, source_batch.supplier_id)
    on conflict (branch_id, product_id, batch_no) do nothing;

    select b.* into target_batch from public.batches b
    where b.branch_id = p_to_branch and b.product_id = source_batch.product_id
      and b.batch_no = source_batch.batch_no
    for update;
    if target_batch.expiry_date <> source_batch.expiry_date then raise exception 'batch_expiry_mismatch'; end if;
    if target_batch.cost_price <> source_batch.cost_price then raise exception 'batch_cost_mismatch'; end if;

    insert into public.stock_transfer_items (transfer_id, from_branch_id, product_id, batch_id, quantity)
    values (transfer_id, source_branch, source_batch.product_id, source_batch.id, line.quantity);

    insert into public.stock_movements (
      branch_id, product_id, batch_id, type, quantity, reference_type, reference_id, user_id, notes
    ) values
      (source_branch, source_batch.product_id, source_batch.id, 'transfer_out', -line.quantity,
        'stock_transfer', transfer_id, auth.uid(), nullif(btrim(p_notes), '')),
      (p_to_branch, source_batch.product_id, target_batch.id, 'transfer_in', line.quantity,
        'stock_transfer', transfer_id, auth.uid(), nullif(btrim(p_notes), ''));
  end loop;
  return transfer_id;
end;
$$;

create function public.check_stock_integrity()
returns table (batch_id uuid, ledger_qty bigint, level_qty integer)
language sql stable security invoker
set search_path = ''
as $$
  with ledger as (
    select movement.batch_id, sum(movement.quantity) as quantity
    from public.stock_movements movement group by movement.batch_id
  )
  select coalesce(ledger.batch_id, level.batch_id), coalesce(ledger.quantity, 0),
    coalesce(level.quantity, 0)
  from ledger
  full join public.stock_levels level on level.batch_id = ledger.batch_id
  where coalesce(ledger.quantity, 0) <> coalesce(level.quantity, 0);
$$;

revoke all on function public.require_stock_role(boolean) from public, anon, authenticated;
revoke all on function public.get_setting(text, uuid, jsonb),
  public.adjust_stock(uuid, integer, text, text), public.create_stock_count(uuid, jsonb),
  public.save_count_items(uuid, jsonb), public.approve_stock_count(uuid, boolean, text),
  public.transfer_stock(uuid, jsonb, text, uuid), public.check_stock_integrity()
from public, anon;
grant execute on function public.get_setting(text, uuid, jsonb),
  public.adjust_stock(uuid, integer, text, text), public.create_stock_count(uuid, jsonb),
  public.save_count_items(uuid, jsonb), public.approve_stock_count(uuid, boolean, text),
  public.transfer_stock(uuid, jsonb, text, uuid), public.check_stock_integrity()
to authenticated;
