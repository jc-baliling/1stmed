do $$
declare
  v_branch uuid := gen_random_uuid();
  v_cashier uuid := gen_random_uuid();
  v_pharmacist uuid := gen_random_uuid();
  v_rx_product uuid := gen_random_uuid();
  v_controlled uuid := gen_random_uuid();
  v_customer uuid;
  v_prescriber uuid;
  v_register uuid;
  v_batch_a uuid;
  v_batch_b uuid;
  v_batch_c uuid;
  v_rx uuid;
  v_rx_item uuid;
  v_controlled_rx uuid;
  v_controlled_item uuid;
  v_key uuid := gen_random_uuid();
  v_sale uuid;
  v_controlled_sale uuid;
  v_today date := (now() at time zone 'Asia/Manila')::date;
  v_payload jsonb;
  v_result jsonb;
  v_checks int := 0;
begin
  insert into auth.users(id,email) values
    (v_cashier,v_cashier || '@example.invalid'), (v_pharmacist,v_pharmacist || '@example.invalid');
  insert into public.branches(id,code,name,timezone) values
    (v_branch,'CX-' || left(v_branch::text,8),'Clinical sale fixture','Asia/Manila');
  insert into public.profiles(id,branch_id,full_name,is_licensed_pharmacist,prc_license_no,pin_hash) values
    (v_cashier,v_branch,'Cashier fixture',false,null,null),
    (v_pharmacist,v_branch,'Licensed fixture',true,'PRC-TEST',extensions.crypt('3141',extensions.gen_salt('bf')));
  insert into public.user_roles(user_id,role,branch_id) values
    (v_cashier,'cashier',v_branch),(v_pharmacist,'pharmacist',v_branch);
  insert into public.settings(branch_id,key,value) values
    (v_branch,'near_expiry_days','90'),(v_branch,'require_counseling','{"rx":true,"controlled":true,"pharmacist_only_otc":false}'),
    (v_branch,'controlled_id_types','["Passport"]');
  insert into public.registers(branch_id,name) values (v_branch,'Clinical fixture') returning id into v_register;
  insert into public.customers(name) values ('Synthetic clinical patient') returning id into v_customer;
  insert into public.prescribers(name,prc_license_no,s2_license_no)
    values ('Synthetic prescriber',gen_random_uuid()::text,'S2-TEST') returning id into v_prescriber;
  insert into public.products(id,sku,brand_name,generic_name,selling_price,vat_type,rx_class) values
    (v_rx_product,v_rx_product::text,'Prescription fixture','Synthetic',10,'exempt','rx'),
    (v_controlled,v_controlled::text,'Controlled sale fixture','Synthetic',20,'exempt','controlled');
  insert into public.batches(branch_id,product_id,batch_no,expiry_date,cost_price)
    values (v_branch,v_rx_product,'RX-NEAR',v_today+30,5) returning id into v_batch_a;
  insert into public.batches(branch_id,product_id,batch_no,expiry_date,cost_price)
    values (v_branch,v_rx_product,'RX-FRESH',v_today+180,5) returning id into v_batch_b;
  insert into public.batches(branch_id,product_id,batch_no,expiry_date,cost_price)
    values (v_branch,v_controlled,'CONTROLLED',v_today+180,5) returning id into v_batch_c;
  insert into public.stock_movements(branch_id,product_id,batch_id,type,quantity)
    values (v_branch,v_rx_product,v_batch_a,'purchase',1),(v_branch,v_rx_product,v_batch_b,'purchase',9),
      (v_branch,v_controlled,v_batch_c,'purchase',3);
  insert into public.prescriptions(branch_id,rx_no,customer_id,prescriber_id,rx_date,rx_type,status,valid_until,created_by,verified_by,verified_at)
    values (v_branch,'RX-SALE-TEST',v_customer,v_prescriber,v_today,'regular','verified',v_today+10,v_cashier,v_pharmacist,now())
    returning id into v_rx;
  insert into public.prescription_items(prescription_id,product_id,prescribed_qty,refills_allowed)
    values (v_rx,v_rx_product,2,1) returning id into v_rx_item;
  insert into public.prescriptions(branch_id,rx_no,customer_id,prescriber_id,rx_date,rx_type,status,valid_until,created_by,verified_by,verified_at)
    values (v_branch,'RX-CR-TEST',v_customer,v_prescriber,v_today,'controlled','verified',v_today+10,v_cashier,v_pharmacist,now())
    returning id into v_controlled_rx;
  insert into public.prescription_items(prescription_id,product_id,prescribed_qty)
    values (v_controlled_rx,v_controlled,1) returning id into v_controlled_item;
  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_cashier,'role','authenticated','app_role','cashier','branch_id',v_branch
  )::text,true);
  set local role authenticated;
  perform public.open_shift(v_register,0);
  v_payload := jsonb_build_object(
    'customer_id',v_customer,'pharmacist',jsonb_build_object('user_id',v_pharmacist,'pin','3141'),
    'counseling_done',true,'payments','[{"method":"cash","amount":20,"tendered":20}]'::jsonb,
    'items',jsonb_build_array(jsonb_build_object('product_id',v_rx_product,'qty',2,'prescription_item_id',v_rx_item))
  );
  assert (public.preview_cart(v_payload) #>> '{totals,grand_total}')::numeric = 20,
    'authorized Rx product could not be priced';
  v_checks := v_checks + 1;
  begin
    perform public.checkout_sale(v_payload,v_key,v_register);
    raise exception 'near-expiry checkout ignored acknowledgment';
  exception when raise_exception then
    assert sqlerrm = 'near_expiry_unacknowledged','wrong near-expiry error';
  end;
  v_checks := v_checks + 1;
  v_payload := jsonb_set(v_payload,'{items,0,near_expiry_ack}','true');
  v_result := public.checkout_sale(jsonb_set(v_payload,'{pharmacist,pin}','"0000"'),v_key,v_register);
  assert v_result ->> 'error' = 'pharmacist_required'
    and not exists (select 1 from public.sales where idempotency_key = v_key),
    'failed pharmacist PIN created a sale';
  v_checks := v_checks + 1;
  v_result := public.checkout_sale(v_payload,v_key,v_register);
  v_sale := (v_result ->> 'sale_id')::uuid;
  assert v_result -> 'rx_nos' @> '["RX-SALE-TEST"]'::jsonb
    and v_result ->> 'pharmacist_name' = 'Licensed fixture'
    and exists (select 1 from public.sales where id = v_sale and customer_id = v_customer)
    and (select count(*) from public.sale_items where sale_id = v_sale and prescription_item_id = v_rx_item) = 2,
    'checkout did not save prescription and customer links across both batches';
  v_checks := v_checks + 1;
  assert (public.checkout_sale(v_payload,v_key,v_register) ->> 'replayed')::boolean,
    'checkout retry did not replay the sale';
  v_checks := v_checks + 1;
  reset role;
  assert (select dispensed_qty from public.prescription_items where id = v_rx_item) = 2
    and (select status from public.prescriptions where id = v_rx) = 'partially_dispensed'
    and (select count(*) from public.dispensing_logs where prescription_item_id = v_rx_item) = 1
    and exists (select 1 from public.pin_attempts where user_id = v_pharmacist and not success),
    'split-batch dispense, replay, or failed PIN accounting is incorrect';
  v_checks := v_checks + 1;
  set local role authenticated;
  perform public.checkout_sale(v_payload,gen_random_uuid(),v_register);
  begin
    perform public.checkout_sale(v_payload,gen_random_uuid(),v_register);
    raise exception 'checkout allowed dispensing after all authorized units';
  exception when raise_exception then
    assert sqlerrm = 'rx_not_verified','wrong exhausted prescription error';
  end;
  v_checks := v_checks + 1;

  v_payload := jsonb_set(v_payload,'{items}',jsonb_build_array(jsonb_build_object(
    'product_id',v_controlled,'qty',1,'prescription_item_id',v_controlled_item)));
  begin
    perform public.checkout_sale(v_payload,gen_random_uuid(),v_register);
    raise exception 'controlled checkout accepted without patient identity';
  exception when raise_exception then
    assert sqlerrm = 'controlled_details_required','wrong controlled detail error';
  end;
  v_checks := v_checks + 1;
  v_payload := v_payload || '{"controlled":{"id_type":"Passport","id_no":"TEST-ID","patient_address":"Synthetic address","rx_serial_no":"RX-TEST","special_form_no":"FORM-TEST"}}';
  v_controlled_sale := (public.checkout_sale(v_payload,gen_random_uuid(),v_register) ->> 'sale_id')::uuid;
  reset role;
  assert (select status from public.prescriptions where id = v_rx) = 'dispensed'
    and (select dispensed_qty from public.prescription_items where id = v_rx_item) = 4,
    'refill allowance did not reach the correct final status';
  v_checks := v_checks + 1;
  assert (select count(*) from public.controlled_drug_register entry
    join public.sale_items item on item.id = entry.sale_item_id
    where item.sale_id = v_controlled_sale and entry.entry_type = 'dispense'
      and entry.quantity = -1 and entry.balance_after = 2 and entry.prescriber_s2_snapshot = 'S2-TEST'
      and entry.pharmacist_prc_snapshot = 'PRC-TEST') = 1,
    'controlled checkout did not record precisely one dispense entry';
  v_checks := v_checks + 1;
  assert not exists (select 1 from public.check_controlled_integrity() where branch_id = v_branch)
    and not exists (select 1 from public.check_stock_integrity() where batch_id in (v_batch_a,v_batch_b,v_batch_c)),
    'checkout left inconsistent stock or controlled balances';
  v_checks := v_checks + 1;
  raise exception 'PASS: % checks',v_checks;
end $$;
