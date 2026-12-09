begin;

create table if not exists public.controlled_balances (
  branch_id uuid not null references public.branches(id),
  product_id uuid not null references public.products(id),
  balance integer not null default 0 check (balance >= 0),
  last_seq bigint not null default 0 check (last_seq >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (branch_id,product_id)
);

create table if not exists public.controlled_drug_register (
  id uuid primary key default gen_random_uuid(),
  branch_id uuid not null,
  product_id uuid not null,
  batch_id uuid,
  seq bigint not null check (seq > 0),
  entry_type text not null check (entry_type in (
    'opening_balance','receipt','dispense','dispense_reversal','adjustment','writeoff','transfer_in','transfer_out'
  )),
  quantity integer not null check (quantity <> 0),
  balance_after integer not null check (balance_after >= 0),
  sale_item_id uuid references public.sale_items(id),
  stock_movement_id uuid unique references public.stock_movements(id),
  patient_name text,
  patient_address text,
  id_type text,
  id_no text,
  prescriber_id uuid references public.prescribers(id),
  prescriber_name_snapshot text,
  prescriber_prc_snapshot text,
  prescriber_s2_snapshot text,
  rx_no text,
  rx_serial_no text,
  special_form_no text,
  pharmacist_id uuid references public.profiles(id),
  pharmacist_name_snapshot text,
  pharmacist_prc_snapshot text,
  notes text,
  created_at timestamptz not null default now(),
  unique (branch_id,product_id,seq),
  foreign key (branch_id,product_id) references public.controlled_balances(branch_id,product_id),
  foreign key (branch_id,product_id,batch_id) references public.batches(branch_id,product_id,id),
  check (
    (entry_type in ('opening_balance','receipt','dispense_reversal','transfer_in') and quantity > 0)
    or (entry_type in ('dispense','writeoff','transfer_out') and quantity < 0)
    or entry_type = 'adjustment'
  )
);

create index if not exists controlled_register_branch_created_idx
  on public.controlled_drug_register(branch_id, created_at desc, id);
create index if not exists controlled_register_sale_item_idx
  on public.controlled_drug_register(sale_item_id) where sale_item_id is not null;

alter table public.controlled_balances enable row level security;
alter table public.controlled_drug_register enable row level security;
revoke all on public.controlled_balances, public.controlled_drug_register from public, anon, authenticated;
grant select on public.controlled_balances, public.controlled_drug_register to authenticated;

drop policy if exists controlled_balances_read on public.controlled_balances;
create policy controlled_balances_read on public.controlled_balances for select to authenticated using (
  (select public.jwt_role()) = 'owner' or (
    (select public.jwt_role()) in ('pharmacist','manager') and branch_id = (select public.jwt_branch())
  )
);
drop policy if exists controlled_register_read on public.controlled_drug_register;
create policy controlled_register_read on public.controlled_drug_register for select to authenticated using (
  (select public.jwt_role()) = 'owner' or (
    (select public.jwt_role()) in ('pharmacist','manager') and branch_id = (select public.jwt_branch())
  )
);

drop trigger if exists controlled_balances_updated_at on public.controlled_balances;
create trigger controlled_balances_updated_at before update on public.controlled_balances
for each row execute function public.set_updated_at();
drop trigger if exists controlled_register_append_only on public.controlled_drug_register;
create trigger controlled_register_append_only before update or delete or truncate on public.controlled_drug_register
for each statement execute function public.block_ledger_changes();

create or replace function public._audit_controlled_entry()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  insert into public.audit_logs(user_id,branch_id,action,table_name,row_id,new_values)
  values (auth.uid(),new.branch_id,'insert','controlled_drug_register',new.id,jsonb_build_object(
    'product_id',new.product_id,'batch_id',new.batch_id,'seq',new.seq,'entry_type',new.entry_type,
    'quantity',new.quantity,'balance_after',new.balance_after,'stock_movement_id',new.stock_movement_id,
    'sale_item_id',new.sale_item_id
  ));
  return null;
end $$;
revoke all on function public._audit_controlled_entry() from public, anon, authenticated;
drop trigger if exists controlled_register_audit on public.controlled_drug_register;
create trigger controlled_register_audit after insert on public.controlled_drug_register
for each row execute function public._audit_controlled_entry();

create or replace function public._register_controlled(
  p_branch_id uuid, p_product_id uuid, p_batch_id uuid, p_entry_type text,
  p_quantity integer, p_stock_movement_id uuid, p_sale_item_id uuid default null,
  p_details jsonb default '{}'::jsonb
) returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_balance public.controlled_balances;
  v_after bigint;
  v_id uuid;
begin
  if p_quantity is null or p_quantity = 0 then raise exception 'invalid_controlled_quantity' using errcode = '22023'; end if;
  if p_stock_movement_id is not null and not exists (
    select 1 from public.stock_movements movement
    where movement.id = p_stock_movement_id and movement.branch_id = p_branch_id
      and movement.product_id = p_product_id and movement.batch_id = p_batch_id
      and movement.quantity = p_quantity
  ) then raise exception 'controlled_movement_mismatch'; end if;
  insert into public.controlled_balances(branch_id,product_id)
  values (p_branch_id,p_product_id) on conflict (branch_id,product_id) do nothing;
  select * into v_balance from public.controlled_balances
  where branch_id = p_branch_id and product_id = p_product_id for update;
  if p_entry_type = 'opening_balance' and v_balance.last_seq <> 0 then raise exception 'controlled_opening_exists'; end if;
  v_after := v_balance.balance::bigint + p_quantity;
  if v_after < 0 or v_after > 2147483647 then raise exception 'controlled_balance_out_of_range'; end if;
  update public.controlled_balances set balance = v_after::integer, last_seq = v_balance.last_seq + 1
  where branch_id = p_branch_id and product_id = p_product_id;
  insert into public.controlled_drug_register(
    branch_id, product_id, batch_id, seq, entry_type, quantity, balance_after, sale_item_id, stock_movement_id,
    patient_name, patient_address, id_type, id_no, prescriber_id, prescriber_name_snapshot,
    prescriber_prc_snapshot, prescriber_s2_snapshot, rx_no, rx_serial_no, special_form_no,
    pharmacist_id, pharmacist_name_snapshot, pharmacist_prc_snapshot, notes
  ) values (
    p_branch_id,p_product_id,p_batch_id,v_balance.last_seq+1,p_entry_type,p_quantity,v_after::integer,p_sale_item_id,p_stock_movement_id,
    p_details ->> 'patient_name',p_details ->> 'patient_address',p_details ->> 'id_type',p_details ->> 'id_no',
    (p_details ->> 'prescriber_id')::uuid,p_details ->> 'prescriber_name_snapshot',
    p_details ->> 'prescriber_prc_snapshot',p_details ->> 'prescriber_s2_snapshot',
    p_details ->> 'rx_no',p_details ->> 'rx_serial_no',p_details ->> 'special_form_no',
    (p_details ->> 'pharmacist_id')::uuid,p_details ->> 'pharmacist_name_snapshot',
    p_details ->> 'pharmacist_prc_snapshot',p_details ->> 'notes'
  ) returning id into v_id;
  return v_id;
end $$;
revoke all on function public._register_controlled(uuid,uuid,uuid,text,integer,uuid,uuid,jsonb) from public, anon, authenticated;

create or replace function public._seed_controlled_opening_balances()
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_position record;
begin
  lock table public.stock_movements in share row exclusive mode;
  for v_position in
    select level.branch_id,level.product_id,sum(level.quantity)::int as quantity
    from public.stock_levels level join public.products product on product.id = level.product_id
    where product.rx_class = 'controlled' and not exists (
      select 1 from public.controlled_balances balance
      where balance.branch_id = level.branch_id and balance.product_id = level.product_id
    )
    group by level.branch_id,level.product_id
    having sum(level.quantity) > 0
    order by level.branch_id,level.product_id
  loop
    perform public._register_controlled(v_position.branch_id,v_position.product_id,null,
      'opening_balance',v_position.quantity,null,null,'{"notes":"Opening balance from stock ledger"}');
  end loop;
end $$;
revoke all on function public._seed_controlled_opening_balances() from public, anon, authenticated;

select public._seed_controlled_opening_balances();

create or replace function public._register_controlled_movement()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_type text;
begin
  if new.type = 'sale' or (new.type = 'return' and new.reference_type in ('void','refund'))
    or not exists (select 1 from public.products where id = new.product_id and rx_class = 'controlled') then
    return null;
  end if;
  v_type := case new.type
    when 'purchase' then 'receipt'
    when 'adjustment' then 'adjustment'
    when 'return' then 'adjustment'
    when 'damage' then 'writeoff'
    when 'expiry_writeoff' then 'writeoff'
    when 'transfer_out' then 'transfer_out'
    when 'transfer_in' then 'transfer_in'
  end;
  if v_type in ('adjustment','writeoff') then
    if auth.uid() is null or coalesce(public.jwt_role(),'') not in ('manager','owner') then
      raise exception 'controlled_requires_manager' using errcode = '42501';
    end if;
    if length(btrim(coalesce(new.notes,''))) < 3 then
      raise exception 'reason_required' using errcode = '22023';
    end if;
  end if;
  perform public._register_controlled(new.branch_id,new.product_id,new.batch_id,v_type,new.quantity,
    new.id,null,jsonb_build_object('notes',new.notes));
  return null;
end $$;
revoke all on function public._register_controlled_movement() from public, anon, authenticated;

drop trigger if exists trg_register_controlled_movement on public.stock_movements;
create trigger trg_register_controlled_movement after insert on public.stock_movements
for each row execute function public._register_controlled_movement();

create or replace view public.v_controlled_register with (security_invoker = true) as
select register.*, product.brand_name, product.generic_name, product.sku, batch.batch_no
from public.controlled_drug_register register
join public.products product on product.id = register.product_id
left join public.batches batch on batch.id = register.batch_id and batch.branch_id = register.branch_id;
revoke all on public.v_controlled_register from public, anon, authenticated;
grant select on public.v_controlled_register to authenticated;

create or replace function public.check_controlled_integrity()
returns table(branch_id uuid, product_id uuid, register_balance integer, stock_qty integer)
language sql stable security invoker
set search_path = ''
as $$
  with totals as (
    select level.branch_id,level.product_id,sum(level.quantity)::int as quantity
    from public.stock_levels level join public.products product on product.id = level.product_id
    where product.rx_class = 'controlled'
    group by level.branch_id,level.product_id
  ), latest as (
    select distinct on (entry.branch_id,entry.product_id)
      entry.branch_id,entry.product_id,entry.seq,entry.balance_after
    from public.controlled_drug_register entry
    order by entry.branch_id,entry.product_id,entry.seq desc
  ), positions as (
    select totals.branch_id,totals.product_id from totals
    union select latest.branch_id,latest.product_id from latest
    union select balance.branch_id,balance.product_id from public.controlled_balances balance
  )
  select position.branch_id,position.product_id,coalesce(latest.balance_after,0),coalesce(totals.quantity,0)
  from positions position
  left join totals using (branch_id,product_id)
  left join latest using (branch_id,product_id)
  left join public.controlled_balances balance using (branch_id,product_id)
  where (
    current_user in ('postgres','supabase_admin','service_role') or public.jwt_role() = 'owner'
    or (public.jwt_role() in ('pharmacist','manager') and position.branch_id = public.jwt_branch())
  ) and (
    coalesce(latest.balance_after,0) <> coalesce(totals.quantity,0)
    or coalesce(balance.balance,0) <> coalesce(latest.balance_after,0)
    or coalesce(balance.last_seq,0) <> coalesce(latest.seq,0)
  );
$$;
revoke all on function public.check_controlled_integrity() from public, anon, authenticated;
grant execute on function public.check_controlled_integrity() to authenticated, service_role;

create or replace function public.adjust_stock(p_batch_id uuid, p_delta integer, p_type text, p_reason text)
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
  if actor_role not in ('manager', 'owner') and exists (
    select 1 from public.products where id = batch.product_id and rx_class = 'controlled'
  ) then
    raise exception 'controlled_requires_manager' using errcode = '42501';
  end if;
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

commit;
