do $$
declare
  v_branch uuid := gen_random_uuid();
  v_cashier uuid := gen_random_uuid();
  v_pharmacist uuid := gen_random_uuid();
  v_rx_product uuid := gen_random_uuid();
  v_otc uuid := gen_random_uuid();
  v_controlled uuid := gen_random_uuid();
  v_patient uuid;
  v_other_customer uuid;
  v_prescriber uuid;
  v_rx uuid;
  v_rx_item uuid;
  v_ingredient uuid;
  v_today date := (now() at time zone 'Asia/Manila')::date;
  v_payload jsonb;
  v_priced jsonb;
  v_context jsonb;
  v_attempt record;
  v_checks integer := 0;
begin
  insert into auth.users(id,email) values
    (v_cashier,v_cashier || '@example.invalid'), (v_pharmacist,v_pharmacist || '@example.invalid');
  insert into public.branches(id,code,name,timezone) values
    (v_branch,'CC-' || left(v_branch::text,8),'Clinical checkout fixture','Asia/Manila');
  insert into public.profiles(id,branch_id,full_name,is_licensed_pharmacist,prc_license_no,pin_hash) values
    (v_cashier,v_branch,'Cashier fixture',false,null,null),
    (v_pharmacist,v_branch,'Licensed fixture',true,'PRC-FIXTURE',extensions.crypt('3141',extensions.gen_salt('bf')));
  insert into public.user_roles(user_id,role,branch_id) values
    (v_cashier,'cashier',v_branch),(v_pharmacist,'pharmacist',v_branch);
  insert into public.settings(branch_id,key,value) values
    (v_branch,'require_counseling','{"rx":true,"controlled":true,"pharmacist_only_otc":false}');
  insert into public.customers(name) values ('Synthetic clinical patient') returning id into v_patient;
  insert into public.customers(name) values ('Other clinical patient') returning id into v_other_customer;
  insert into public.prescribers(name,prc_license_no)
    values ('Synthetic prescriber',gen_random_uuid()::text) returning id into v_prescriber;
  insert into public.products(id,sku,brand_name,generic_name,selling_price,vat_type,rx_class) values
    (v_rx_product,v_rx_product::text,'Clinical prescription item','Synthetic',10,'vatable','rx'),
    (v_otc,v_otc::text,'Clinical allergy fixture','Synthetic',10,'vatable','otc'),
    (v_controlled,v_controlled::text,'Clinical controlled fixture','Synthetic',10,'vatable','controlled');
  insert into public.active_ingredients(name) values ('Fixture ingredient ' || v_otc) returning id into v_ingredient;
  insert into public.product_ingredients(product_id,active_ingredient_id) values (v_otc,v_ingredient);
  insert into public.customer_allergies(customer_id,active_ingredient_id,severity,reaction,noted_by)
    values (v_patient,v_ingredient,'severe','Synthetic reaction',v_pharmacist);
  insert into public.prescriptions(branch_id,rx_no,customer_id,prescriber_id,rx_date,rx_type,status,valid_until,created_by,verified_by,verified_at)
  values (v_branch,'RX-CLINICAL',v_patient,v_prescriber,v_today,'regular','verified',v_today+10,v_cashier,v_pharmacist,now())
  returning id into v_rx;
  insert into public.prescription_items(prescription_id,product_id,prescribed_qty)
    values (v_rx,v_rx_product,2) returning id into v_rx_item;

  -- The internal checkout helper is exercised as the SQL Editor role with cashier claims.
  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_cashier,'role','authenticated','app_role','cashier','branch_id',v_branch
  )::text,true);
  v_payload := jsonb_build_object('customer_id',v_patient,'counseling_done',true,
    'pharmacist',jsonb_build_object('user_id',v_pharmacist,'pin','3141'),
    'items',jsonb_build_array(jsonb_build_object('prescription_item_id',v_rx_item)));
  v_priced := jsonb_build_object('lines',jsonb_build_array(jsonb_build_object(
    'item_index',0,'product_id',v_rx_product,'base_qty',1)));

  for v_attempt in select * from (values
    (v_payload - 'pharmacist',v_priced,'pharmacist_required'),
    (v_payload #- '{items,0,prescription_item_id}',v_priced,'rx_required'),
    (jsonb_set(v_payload,'{customer_id}',to_jsonb(v_other_customer)),v_priced,'rx_customer_mismatch'),
    (v_payload - 'counseling_done',v_priced,'counseling_required'),
    (v_payload,jsonb_set(v_priced,'{lines,0,base_qty}','3'),'rx_exceeds_remaining'),
    (v_payload,jsonb_set(v_priced,'{lines,0,product_id}',to_jsonb(v_controlled)),'rx_product_mismatch')
  ) as attempts(payload,priced,expected)
  loop
    begin
      perform public._rx_checkout_context(v_branch,v_attempt.payload,v_attempt.priced,v_today);
      raise exception 'invalid clinical checkout request was accepted';
    exception when raise_exception then
      assert sqlerrm = v_attempt.expected, format('expected %s, got %s',v_attempt.expected,sqlerrm);
    end;
    v_checks := v_checks + 1;
  end loop;
  v_context := public._rx_checkout_context(v_branch,jsonb_set(v_payload,'{pharmacist,pin}','"0000"'),v_priced,v_today);
  assert v_context ->> 'error' = 'pharmacist_required'
    and exists (select 1 from public.pin_attempts where user_id = v_pharmacist and not success),
    'incorrect pharmacist PIN was accepted or its attempt was not recorded';
  v_checks := v_checks + 1;
  v_context := public._rx_checkout_context(v_branch,v_payload,v_priced,v_today);
  assert v_context ->> 'pharmacist_id' = v_pharmacist::text
    and v_context #>> '{lines,0,prescription_item_id}' = v_rx_item::text
    and v_context #>> '{lines,0,rx_no}' = 'RX-CLINICAL'
    and not (v_context ? 'pin' or v_context ? 'pharmacist'),
    'valid clinical context is missing or contains PIN credentials';
  v_checks := v_checks + 1;

  v_priced := jsonb_set(v_priced,'{lines,0,product_id}',to_jsonb(v_otc));
  v_payload := jsonb_build_object('customer_id',v_patient,'items',jsonb_build_array('{}'::jsonb));
  begin
    perform public._rx_checkout_context(v_branch,v_payload,v_priced,v_today);
    raise exception 'allergy conflict did not require acknowledgment';
  exception when raise_exception then
    assert sqlerrm = 'allergy_unacknowledged', 'incorrect missing allergy acknowledgment error';
  end;
  v_checks := v_checks + 1;
  v_payload := jsonb_set(v_payload,'{items,0,allergy_ack}','{"reason":"Reviewed the fixture allergy"}');
  v_context := public._rx_checkout_context(v_branch,v_payload,v_priced,v_today);
  assert v_context #>> '{lines,0,allergy_ack_reason}' = 'Reviewed the fixture allergy',
    'OTC acknowledgment was not retained in checkout context';
  v_checks := v_checks + 1;

  set local role authenticated;
  v_context := public.preview_cart(jsonb_build_object('customer_id',v_patient,
    'items',jsonb_build_array(jsonb_build_object('product_id',v_otc,'qty',1))));
  assert exists (select 1 from jsonb_array_elements(v_context -> 'warnings') as warning(value)
    where warning.value ->> 'code' = 'allergy' and warning.value ->> 'severity' = 'severe'
      and warning.value ->> 'ingredient_id' = v_ingredient::text and not (warning.value ? 'reaction')),
    'cashier preview did not expose the redacted allergy warning';
  v_checks := v_checks + 1;
  assert not has_function_privilege('public._rx_checkout_context(uuid,jsonb,jsonb,date)','EXECUTE'),
    'authenticated role can invoke internal clinical validation';
  v_checks := v_checks + 1;
  reset role;
  raise exception 'PASS: % checks',v_checks;
end $$;
