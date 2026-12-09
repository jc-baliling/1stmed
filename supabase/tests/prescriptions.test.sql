do $$
declare
  v_branch uuid := gen_random_uuid();
  v_foreign uuid := gen_random_uuid();
  v_cashier uuid := gen_random_uuid();
  v_pharmacist uuid := gen_random_uuid();
  v_unlicensed uuid := gen_random_uuid();
  v_rx_product uuid := gen_random_uuid();
  v_controlled_product uuid := gen_random_uuid();
  v_customer uuid;
  v_prescriber uuid;
  v_rx uuid;
  v_controlled uuid;
  v_expired uuid;
  v_rejected uuid;
  v_cancelled uuid;
  v_today date := (now() at time zone 'Asia/Manila')::date;
  v_path text;
  v_payload jsonb;
  v_checklist jsonb := '{"patient_identified":true,"prescriber_license_checked":true,"dates_valid":true,"dose_and_quantity_reasonable":true,"no_alterations":true,"controlled_form_checked":true}';
  v_availability jsonb;
  v_checks int := 0;
begin
  insert into auth.users(id,email) values (v_cashier,v_cashier || '@example.invalid'),
    (v_pharmacist,v_pharmacist || '@example.invalid'), (v_unlicensed,v_unlicensed || '@example.invalid');
  insert into public.branches(id,code,name,timezone) values
    (v_branch,'RXA-' || left(v_branch::text,8),'Prescription test','Asia/Manila'),
    (v_foreign,'RXB-' || left(v_foreign::text,8),'Foreign prescription test','Asia/Manila');
  insert into public.profiles(id,branch_id,full_name,is_licensed_pharmacist,prc_license_no) values
    (v_cashier,v_branch,'Cashier fixture',false,null),
    (v_pharmacist,v_branch,'Licensed fixture',true,'PRC-FIXTURE'),
    (v_unlicensed,v_branch,'Unlicensed fixture',false,null);
  insert into public.settings(branch_id,key,value) values
    (v_branch,'rx_validity_days','{"rx":90,"controlled":30}');
  insert into public.customers(name) values ('Synthetic patient') returning id into v_customer;
  insert into public.prescribers(name,prc_license_no)
    values ('Synthetic prescriber',gen_random_uuid()::text) returning id into v_prescriber;
  insert into public.products(id,sku,brand_name,generic_name,selling_price,vat_type,rx_class) values
    (v_rx_product,v_rx_product::text,'Prescription fixture','Synthetic',10,'exempt','rx'),
    (v_controlled_product,v_controlled_product::text,'Controlled fixture','Synthetic',10,'exempt','controlled');
  v_path := v_branch || '/' || extract(year from v_today)::int || '/' || gen_random_uuid() || '.pdf';

  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_cashier,'role','authenticated','app_role','cashier','branch_id',v_branch
  )::text,true);
  set local role authenticated;
  insert into storage.objects(bucket_id,name,owner_id) values ('rx-scans',v_path,v_cashier::text);
  assert not exists (select 1 from storage.objects where bucket_id = 'rx-scans' and name = v_path),
    'cashier could directly list a private prescription scan';
  v_checks := v_checks + 1;
  begin
    insert into storage.objects(bucket_id,name,owner_id) values (
      'rx-scans',replace(v_path,v_branch::text,v_foreign::text),v_cashier::text
    );
    raise exception 'cashier uploaded a foreign scan';
  exception when insufficient_privilege then null;
  end;
  v_checks := v_checks + 1;

  v_payload := jsonb_build_object(
    'customer_id',v_customer,'prescriber_id',v_prescriber,'rx_date',v_today,'rx_type','regular',
    'notes','Synthetic clinical note','image_paths',jsonb_build_array(v_path),
    'items',jsonb_build_array(jsonb_build_object('product_id',v_rx_product,'prescribed_qty',5,'refills_allowed',1,'directions','Synthetic directions'))
  );
  v_rx := public.create_prescription(v_payload);
  assert not exists (select 1 from public.prescriptions where id = v_rx)
    and not has_table_privilege('public.prescription_items','INSERT,UPDATE,DELETE'),
    'cashier has direct prescription access';
  v_checks := v_checks + 1;
  begin
    perform public.verify_prescription(v_rx,v_checklist);
    raise exception 'cashier verified a prescription';
  exception when insufficient_privilege then
    assert sqlerrm = 'pharmacist_required', 'incorrect cashier verification error';
  end;
  v_checks := v_checks + 1;
  begin
    perform public.create_prescription(jsonb_set(v_payload,'{rx_date}',to_jsonb(v_today+1)));
    raise exception 'future-dated prescription was accepted';
  exception when invalid_parameter_value then
    assert sqlerrm = 'rx_date_in_future', 'incorrect future prescription error';
  end;
  v_checks := v_checks + 1;
  v_expired := public.create_prescription(jsonb_set(v_payload - 'image_paths','{rx_date}',to_jsonb(v_today-91)));
  v_controlled := public.create_prescription(jsonb_set(v_payload - 'image_paths','{items,0,product_id}',to_jsonb(v_controlled_product)));
  v_rejected := public.create_prescription(v_payload - 'image_paths');
  v_cancelled := public.create_prescription(v_payload - 'image_paths');

  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_unlicensed,'role','authenticated','app_role','pharmacist','branch_id',v_branch
  )::text,true);
  begin
    perform public.verify_prescription(v_rx,v_checklist);
    raise exception 'unlicensed pharmacist verified a prescription';
  exception when insufficient_privilege then
    assert sqlerrm = 'pharmacist_required', 'incorrect unlicensed verification error';
  end;
  v_checks := v_checks + 1;

  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_pharmacist,'role','authenticated','app_role','pharmacist','branch_id',v_branch
  )::text,true);
  assert (select status from public.prescriptions where id = v_rx) = 'pending',
    'captured prescription did not start pending';
  v_checks := v_checks + 1;
  begin
    perform public.verify_prescription(v_rx,v_checklist - 'dates_valid');
    raise exception 'incomplete checklist was accepted';
  exception when raise_exception then
    assert sqlerrm = 'rx_checklist_incomplete', 'incorrect checklist error';
  end;
  v_checks := v_checks + 1;
  begin
    perform public.verify_prescription(v_expired,v_checklist);
    raise exception 'expired prescription was verified';
  exception when raise_exception then
    assert sqlerrm = 'rx_expired', 'incorrect expiration error';
  end;
  v_checks := v_checks + 1;
  begin
    perform public.verify_prescription(v_controlled,v_checklist);
    raise exception 'controlled prescription was verified without S2';
  exception when raise_exception then
    assert sqlerrm = 'prescriber_s2_missing', 'incorrect controlled prescription error';
  end;
  v_checks := v_checks + 1;
  perform public.verify_prescription(v_rx,v_checklist);
  assert exists (select 1 from public.prescriptions where id = v_rx and status = 'verified' and verified_by = v_pharmacist),
    'licensed verification was not recorded';
  v_checks := v_checks + 1;
  assert public.authorize_rx_scan(v_rx,v_path)
    and not exists (select 1 from storage.objects where bucket_id = 'rx-scans' and name = v_path),
    'scan authorization bypassed the private storage policy';
  v_checks := v_checks + 1;
  perform public.reject_prescription(v_rejected,'Synthetic rejection');
  perform public.cancel_prescription(v_cancelled,'Synthetic cancellation');
  assert (select status from public.prescriptions where id = v_rejected) = 'rejected'
    and (select status from public.prescriptions where id = v_cancelled) = 'cancelled',
    'reject or cancel did not set the final status';
  v_checks := v_checks + 1;

  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_cashier,'role','authenticated','app_role','cashier','branch_id',v_branch
  )::text,true);
  v_availability := public.get_rx_availability(v_customer);
  assert jsonb_array_length(v_availability) = 1 and (v_availability #>> '{0,items,0,remaining_qty}')::int = 10
    and not ((v_availability -> 0) ?| array['notes','image_paths','prescriber_id'])
    and not ((v_availability #> '{0,items,0}') ? 'directions'),
    'cashier availability exposed sensitive fields or the wrong refill quantity';
  v_checks := v_checks + 1;
  begin
    perform public.authorize_rx_scan(v_rx,v_path);
    raise exception 'cashier was allowed to sign a prescription scan';
  exception when insufficient_privilege then null;
  end;
  v_checks := v_checks + 1;
  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_pharmacist,'role','authenticated','app_role','pharmacist','branch_id',v_foreign
  )::text,true);
  assert not exists (select 1 from public.prescriptions where id = v_rx)
    and public.get_rx_availability(v_customer) = '[]'::jsonb,
    'foreign branch could access the prescription';
  v_checks := v_checks + 1;
  reset role;
  assert (select status from public.prescriptions where id = v_expired) = 'expired',
    'availability did not expire old prescriptions';
  v_checks := v_checks + 1;
  raise exception 'PASS: % checks',v_checks;
end $$;
