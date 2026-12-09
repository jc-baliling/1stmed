begin;

create or replace function public._checkout_allergy_warnings(p_customer_id uuid,p_lines jsonb)
returns jsonb
language sql stable
set search_path = ''
as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'code','allergy','item_index',line.item_index,'product_id',line.product_id,
    'ingredient_id',ingredient.id,'ingredient_name',ingredient.name,'severity',allergy.severity
  ) order by line.item_index,ingredient.name,ingredient.id), '[]')
  from jsonb_to_recordset(p_lines) as line(item_index integer,product_id uuid)
  join public.product_ingredients composition on composition.product_id = line.product_id
  join public.customer_allergies allergy on allergy.active_ingredient_id = composition.active_ingredient_id
    and allergy.customer_id = p_customer_id
  join public.active_ingredients ingredient on ingredient.id = allergy.active_ingredient_id
  join public.customers customer on customer.id = allergy.customer_id and customer.is_active and customer.deleted_at is null;
$$;

create or replace function public._rx_checkout_context(
  p_branch uuid,p_payload jsonb,p_priced jsonb,p_today date
) returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_role text := coalesce(public.jwt_role(),'');
  v_customer_id uuid := (p_payload ->> 'customer_id')::uuid;
  v_customer public.customers;
  v_pharmacist_id uuid;
  v_pharmacist public.profiles;
  v_requires_pharmacist boolean;
  v_counseling jsonb := public.get_setting('require_counseling',p_branch,
    '{"rx":true,"controlled":true,"pharmacist_only_otc":false}');
  v_counseling_done boolean := coalesce(p_payload -> 'counseling_done' = 'true'::jsonb,false);
  v_identity jsonb := p_payload -> 'controlled';
  v_id_types jsonb := public.get_setting('controlled_id_types',p_branch,
    '["Passport","Driver''s license","UMID","PhilID","Other government ID"]');
  v_allergies jsonb;
  v_lines jsonb := '[]';
  v_used jsonb := '{}';
  v_rx_ids uuid[];
  v_line record;
  v_rx_item public.prescription_items;
  v_rx public.prescriptions;
  v_prescriber public.prescribers;
  v_line_id uuid;
  v_line_rx_no text;
  v_ack text;
  v_substitution text;
  v_claimed bigint;
  v_snapshot jsonb;
begin
  if v_customer_id is not null then
    select * into v_customer from public.customers where id = v_customer_id and is_active and deleted_at is null;
    if not found then raise exception 'customer_unavailable'; end if;
  end if;
  select exists (
    select 1 from jsonb_to_recordset(p_priced -> 'lines') as line(product_id uuid)
    join public.products product on product.id = line.product_id
    where product.rx_class in ('rx','controlled') or product.requires_pharmacist
  ) into v_requires_pharmacist;
  if v_requires_pharmacist then
    if v_role in ('pharmacist','manager','owner') and public._licensed_pharmacist(auth.uid()) then
      v_pharmacist_id := auth.uid();
      select * into v_pharmacist from public.profiles where id = v_pharmacist_id
        and is_active and is_licensed_pharmacist and coalesce(btrim(prc_license_no),'') <> '';
      if not found then raise exception 'pharmacist_required'; end if;
    else
      if coalesce(p_payload #>> '{pharmacist,user_id}','') = '' or coalesce(p_payload #>> '{pharmacist,pin}','') = '' then
        raise exception 'pharmacist_required';
      end if;
      v_pharmacist_id := (p_payload #>> '{pharmacist,user_id}')::uuid;
      if public._verify_staff_pin(v_pharmacist_id,p_payload #>> '{pharmacist,pin}',
        array['pharmacist','manager','owner'],p_branch,false,true) is null then
        return jsonb_build_object('ok',false,'error','pharmacist_required');
      end if;
      select * into strict v_pharmacist from public.profiles where id = v_pharmacist_id;
    end if;
  end if;

  -- Lock the requested items in ID order before the parent prescriptions or stock.
  select coalesce(array_agg(locked.id),'{}'::uuid[]) into v_rx_ids
  from (
    select item.id
    from public.prescription_items item join public.prescriptions rx on rx.id = item.prescription_id
    where rx.branch_id = p_branch and item.id in (
      select request.prescription_item_id
      from jsonb_to_recordset(p_payload -> 'items') as request(prescription_item_id uuid)
    )
    order by item.id for update of item
  ) locked;
  perform 1 from public.prescriptions rx where rx.branch_id = p_branch and exists (
    select 1 from public.prescription_items item where item.prescription_id = rx.id and item.id = any(v_rx_ids)
  ) order by rx.id for update of rx;

  v_allergies := public._checkout_allergy_warnings(v_customer_id,p_priced -> 'lines');
  for v_line in
    select line.item_index,line.product_id,line.base_qty,product.rx_class,product.requires_pharmacist,
      p_payload -> 'items' -> line.item_index as request
    from jsonb_to_recordset(p_priced -> 'lines') as line(item_index integer,product_id uuid,base_qty integer)
    join public.products product on product.id = line.product_id
    order by line.item_index
  loop
    v_line_id := null;
    v_line_rx_no := null;
    v_snapshot := null;
    v_substitution := null;
    v_ack := null;
    if v_line.rx_class in ('rx','controlled') then
      v_line_id := (v_line.request ->> 'prescription_item_id')::uuid;
      if v_line_id is null then raise exception 'rx_required'; end if;
      if not (v_line_id = any(v_rx_ids)) then raise exception 'rx_not_verified'; end if;
      select * into strict v_rx_item from public.prescription_items where id = v_line_id;
      select * into strict v_rx from public.prescriptions where id = v_rx_item.prescription_id;
      if v_customer_id is distinct from v_rx.customer_id then raise exception 'rx_customer_mismatch'; end if;
      if v_rx.status = 'expired' or v_rx.valid_until < p_today then raise exception 'rx_expired'; end if;
      if v_rx.status not in ('verified','partially_dispensed') then raise exception 'rx_not_verified'; end if;
      if v_rx_item.product_id <> v_line.product_id then
        v_substitution := nullif(btrim(v_line.request ->> 'substitution_note'),'');
        if v_substitution is null or not exists (
          select 1 from public.product_relations relation where relation.type = 'substitute' and (
            (relation.product_id = v_rx_item.product_id and relation.related_id = v_line.product_id)
            or (relation.related_id = v_rx_item.product_id and relation.product_id = v_line.product_id)
          )
        ) then raise exception 'rx_product_mismatch'; end if;
      end if;
      v_claimed := coalesce((v_used ->> v_line_id::text)::bigint,0) + v_line.base_qty;
      if v_claimed > v_rx_item.prescribed_qty::bigint * (1 + v_rx_item.refills_allowed::bigint) - v_rx_item.dispensed_qty then
        raise exception 'rx_exceeds_remaining';
      end if;
      v_used := jsonb_set(v_used,array[v_line_id::text],to_jsonb(v_claimed));
      v_line_rx_no := v_rx.rx_no;
      if v_line.rx_class = 'controlled' then
        if v_rx.rx_type <> 'controlled' or jsonb_typeof(v_identity) is distinct from 'object'
          or coalesce(btrim(v_identity ->> 'id_type'),'') = ''
          or not (v_id_types @> jsonb_build_array(v_identity ->> 'id_type'))
          or coalesce(btrim(v_identity ->> 'id_no'),'') = ''
          or coalesce(btrim(v_identity ->> 'patient_address'),'') = ''
          or coalesce(btrim(v_identity ->> 'rx_serial_no'),'') = ''
          or coalesce(btrim(v_identity ->> 'special_form_no'),'') = '' then
          raise exception 'controlled_details_required';
        end if;
        select * into strict v_prescriber from public.prescribers where id = v_rx.prescriber_id;
        if coalesce(btrim(v_prescriber.s2_license_no),'') = '' then raise exception 'prescriber_s2_missing'; end if;
        v_snapshot := jsonb_build_object(
          'patient_name',v_customer.name,'patient_address',btrim(v_identity ->> 'patient_address'),
          'id_type',v_identity ->> 'id_type','id_no',btrim(v_identity ->> 'id_no'),
          'prescriber_id',v_prescriber.id,'prescriber_name_snapshot',v_prescriber.name,
          'prescriber_prc_snapshot',v_prescriber.prc_license_no,'prescriber_s2_snapshot',v_prescriber.s2_license_no,
          'rx_no',v_rx.rx_no,'rx_serial_no',btrim(v_identity ->> 'rx_serial_no'),
          'special_form_no',btrim(v_identity ->> 'special_form_no'),'pharmacist_id',v_pharmacist_id,
          'pharmacist_name_snapshot',v_pharmacist.full_name,'pharmacist_prc_snapshot',v_pharmacist.prc_license_no
        );
      end if;
    end if;
    if not v_counseling_done and (
      (v_line.rx_class = 'rx' and coalesce(v_counseling -> 'rx' = 'true'::jsonb,true))
      or (v_line.rx_class = 'controlled' and coalesce(v_counseling -> 'controlled' = 'true'::jsonb,true))
      or (v_line.rx_class = 'otc' and v_line.requires_pharmacist
        and coalesce(v_counseling -> 'pharmacist_only_otc' = 'true'::jsonb,false))
    ) then raise exception 'counseling_required'; end if;

    if v_allergies @> jsonb_build_array(jsonb_build_object('item_index',v_line.item_index)) then
      v_ack := nullif(btrim(v_line.request #>> '{allergy_ack,reason}'),'');
      if coalesce(length(v_ack),0) < 3 then raise exception 'allergy_unacknowledged'; end if;
    end if;
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'item_index',v_line.item_index,'rx_class',v_line.rx_class,'requires_pharmacist',v_line.requires_pharmacist,
      'prescription_item_id',v_line_id,'rx_no',v_line_rx_no,'substitution_note',v_substitution,
      'allergy_ack_reason',v_ack,'controlled_snapshot',v_snapshot,
      'near_expiry_ack',coalesce(v_line.request -> 'near_expiry_ack' = 'true'::jsonb,false)
    ));
  end loop;

  return jsonb_build_object(
    'customer_id',v_customer_id,'pharmacist_id',v_pharmacist_id,'pharmacist_name',v_pharmacist.full_name,
    'pharmacist_prc_no',v_pharmacist.prc_license_no,'counseling_done',v_counseling_done,
    'lines',v_lines,'allergy_warnings',v_allergies
  );
end $$;

revoke all on function public._checkout_allergy_warnings(uuid,jsonb),
  public._rx_checkout_context(uuid,jsonb,jsonb,date) from public, anon, authenticated;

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
    'warnings', v_warnings || public._checkout_allergy_warnings(
      (p_payload ->> 'customer_id')::uuid,v_price -> 'lines'
    ),
    'lines', (select jsonb_agg(line.value - 'statutory_discount_id_no' order by line.position)
      from jsonb_array_elements(v_price -> 'lines') with ordinality as line(value, position))
  );
end $$;

commit;
