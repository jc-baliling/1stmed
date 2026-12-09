do $$
declare
  v_branch uuid := gen_random_uuid();
  v_manager uuid := gen_random_uuid();
  v_product uuid := gen_random_uuid();
  v_customer uuid;
  v_prescriber uuid;
  v_register uuid;
  v_batch uuid;
  v_shift uuid;
  v_rx uuid;
  v_rx_item uuid;
  v_sale uuid;
  v_sale_item uuid;
  v_refund_items jsonb;
  v_receipt jsonb;
  v_payload jsonb;
  v_result jsonb;
  v_today date := (now() at time zone 'Asia/Manila')::date;
  v_checks int := 0;
begin
  insert into auth.users(id,email) values (v_manager,v_manager || '@example.invalid');
  insert into public.branches(id,code,name,timezone) values
    (v_branch,'RV-' || left(v_branch::text,8),'Clinical reversal fixture','Asia/Manila');
  insert into public.profiles(id,branch_id,full_name,is_licensed_pharmacist,prc_license_no)
    values (v_manager,v_branch,'Licensed manager fixture',true,'PRC-REVERSAL');
  insert into public.user_roles(user_id,role,branch_id) values (v_manager,'manager',v_branch);
  insert into public.settings(branch_id,key,value) values
    (v_branch,'allow_rx_refund','false'), (v_branch,'void_requires_open_shift','false'),
    (v_branch,'controlled_id_types','["Passport"]');
  insert into public.registers(branch_id,name) values (v_branch,'Reversal fixture') returning id into v_register;
  insert into public.customers(name) values ('Synthetic reversal patient') returning id into v_customer;
  insert into public.prescribers(name,prc_license_no,s2_license_no)
    values ('Synthetic prescriber',gen_random_uuid()::text,'S2-REVERSAL') returning id into v_prescriber;
  insert into public.products(id,sku,brand_name,generic_name,selling_price,vat_type,rx_class) values
    (v_product,v_product::text,'Reversal controlled fixture','Synthetic',20,'exempt','controlled');
  insert into public.batches(branch_id,product_id,batch_no,expiry_date,cost_price)
    values (v_branch,v_product,'REVERSAL',v_today+180,5) returning id into v_batch;
  insert into public.stock_movements(branch_id,product_id,batch_id,type,quantity)
    values (v_branch,v_product,v_batch,'purchase',5);
  insert into public.prescriptions(branch_id,rx_no,customer_id,prescriber_id,rx_date,rx_type,status,valid_until,created_by,verified_by,verified_at)
    values (v_branch,'RX-REVERSAL-TEST',v_customer,v_prescriber,v_today,'controlled','verified',v_today+10,v_manager,v_manager,now())
    returning id into v_rx;
  insert into public.prescription_items(prescription_id,product_id,prescribed_qty)
    values (v_rx,v_product,3) returning id into v_rx_item;

  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_manager,'role','authenticated','app_role','manager','branch_id',v_branch
  )::text,true);
  set local role authenticated;
  v_shift := public.open_shift(v_register,0);
  v_payload := jsonb_build_object(
    'customer_id',v_customer,'counseling_done',true,
    'items',jsonb_build_array(jsonb_build_object('product_id',v_product,'qty',1,'prescription_item_id',v_rx_item)),
    'payments','[{"method":"cash","amount":20,"tendered":20}]'::jsonb,
    'controlled','{"id_type":"Passport","id_no":"SYNTHETIC-ID","patient_address":"Synthetic address","rx_serial_no":"RX-TEST","special_form_no":"FORM-TEST"}'::jsonb
  );
  v_sale := (public.checkout_sale(v_payload,gen_random_uuid(),v_register) ->> 'sale_id')::uuid;
  select id into strict v_sale_item from public.sale_items where sale_id = v_sale;
  v_refund_items := jsonb_build_array(jsonb_build_object('sale_item_id',v_sale_item,'qty',1));
  begin
    perform public.refund_sale(v_sale,v_refund_items,'Synthetic refund','cash');
    raise exception 'disabled controlled refund succeeded';
  exception when raise_exception then
    assert sqlerrm = 'rx_refund_not_allowed', 'incorrect blocked refund error';
  end;
  v_checks := v_checks + 1;

  perform public.set_pharmacist_license(v_manager,true,'PRC-UPDATED');
  v_receipt := public.get_receipt(v_sale);
  assert v_receipt #>> '{lines,0,rx_no}' = 'RX-REVERSAL-TEST'
    and v_receipt #>> '{lines,0,pharmacist_name}' = 'Licensed manager fixture'
    and v_receipt #>> '{lines,0,pharmacist_prc_no}' = 'PRC-REVERSAL'
    and not ((v_receipt -> 'lines' -> 0) ?| array['patient_address','id_no','directions','allergy_ack_reason']),
    'receipt did not present the correct limited prescription details';
  v_checks := v_checks + 1;

  v_result := public.void_sale(v_sale,'Synthetic same-shift void');
  assert v_result ->> 'status' = 'voided' and (select quantity from public.stock_levels where batch_id = v_batch) = 5
    and (select dispensed_qty from public.prescription_items where id = v_rx_item) = 0
    and (select status from public.prescriptions where id = v_rx) = 'verified',
    'void did not restore original stock and dispense authorization';
  v_checks := v_checks + 1;
  assert exists (select 1 from public.controlled_drug_register where sale_item_id = v_sale_item
    and entry_type = 'dispense_reversal' and quantity = 1 and balance_after = 5 and id_no = 'SYNTHETIC-ID')
    and (select count(*) from public.dispensing_logs where sale_item_id = v_sale_item and event_type in ('dispense','void')) = 2,
    'void did not append the controlled reversal and preserve the dispensing history';
  v_checks := v_checks + 1;
  begin
    perform public.void_sale(v_sale,'Duplicate void');
    raise exception 'second controlled void succeeded';
  exception when raise_exception then
    assert sqlerrm = 'already_voided', 'wrong repeated void error';
  end;
  v_checks := v_checks + 1;

  v_sale := (public.checkout_sale(v_payload,gen_random_uuid(),v_register) ->> 'sale_id')::uuid;
  select id into strict v_sale_item from public.sale_items where sale_id = v_sale;
  v_refund_items := jsonb_build_array(jsonb_build_object('sale_item_id',v_sale_item,'qty',1));
  reset role;
  update public.settings set value = 'true' where branch_id = v_branch and key = 'allow_rx_refund';
  set local role authenticated;
  v_result := public.refund_sale(v_sale,v_refund_items,'Synthetic refund allowed by setting','cash');
  assert v_result ->> 'status' = 'refunded'
    and exists (select 1 from public.refund_items where refund_id = (v_result ->> 'refund_id')::uuid and not restocked)
    and (select quantity from public.stock_levels where batch_id = v_batch) = 4
    and (select dispensed_qty from public.prescription_items where id = v_rx_item) = 1,
    'enabled prescription refund incorrectly restored stock or authorized another dispense';
  v_checks := v_checks + 1;

  v_sale := (public.checkout_sale(v_payload,gen_random_uuid(),v_register) ->> 'sale_id')::uuid;
  perform public.close_shift(v_shift,20,'{}',null);
  begin
    perform public.void_sale(v_sale,'Closed shift');
    raise exception 'prescription sale voided after shift close';
  exception when raise_exception then
    assert sqlerrm = 'shift_closed', 'wrong closed prescription shift error';
  end;
  v_checks := v_checks + 1;

  reset role;
  assert not exists (select 1 from public.check_controlled_integrity() where branch_id = v_branch)
    and not exists (select 1 from public.check_stock_integrity() where batch_id = v_batch),
    'void or refund left inconsistent controlled balances or stock';
  v_checks := v_checks + 1;
  raise exception 'PASS: % checks',v_checks;
end $$;
