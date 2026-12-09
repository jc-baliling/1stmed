do $$
declare
  v_branch uuid := gen_random_uuid();
  v_other_branch uuid := gen_random_uuid();
  v_cashier uuid := gen_random_uuid();
  v_pharmacist uuid := gen_random_uuid();
  v_manager uuid := gen_random_uuid();
  v_other_manager uuid := gen_random_uuid();
  v_customer uuid;
  v_ingredient uuid;
  v_register uuid;
  v_shift uuid;
  v_sale uuid;
  v_private jsonb;
  v_term text := 'Phase 4 customer ' || left(gen_random_uuid()::text, 8);
  v_checks int := 0;
begin
  assert exists (select 1 from vault.secrets where name = 'phi_key'),
    'Create the development phi_key in Supabase Vault before running this test';
  insert into auth.users(id,email) values
    (v_cashier,v_cashier || '@example.invalid'), (v_pharmacist,v_pharmacist || '@example.invalid'),
    (v_manager,v_manager || '@example.invalid'), (v_other_manager,v_other_manager || '@example.invalid');
  insert into public.branches(id,code,name) values
    (v_branch,'P4A-' || left(v_branch::text,8),'Phase 4 fixture'),
    (v_other_branch,'P4B-' || left(v_other_branch::text,8),'Other branch fixture');
  insert into public.profiles(id,branch_id,full_name) values
    (v_cashier,v_branch,'Cashier fixture'), (v_pharmacist,v_branch,'Pharmacist fixture'),
    (v_manager,v_branch,'Manager fixture'), (v_other_manager,v_other_branch,'Other manager fixture');
  insert into public.user_roles(user_id,role,branch_id) values
    (v_cashier,'cashier',v_branch), (v_pharmacist,'pharmacist',v_branch),
    (v_manager,'manager',v_branch), (v_other_manager,'manager',v_other_branch);
  insert into public.active_ingredients(name) values ('Allergy fixture ' || v_term) returning id into v_ingredient;

  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_cashier,'role','authenticated','app_role','cashier','branch_id',v_branch
  )::text,true);
  set local role authenticated;
  insert into public.customers(name,phone)
    values (v_term,'09170000000') returning id into v_customer;
  assert exists (select 1 from public.search_customers(v_term,20) where id = v_customer and not has_allergies),
    'cashier could not create or search a customer';
  v_checks := v_checks + 1;
  assert not has_column_privilege('public.customers','senior_id_enc','SELECT')
    and not has_column_privilege('public.customers','pwd_id_enc','SELECT')
    and not has_column_privilege('public.customers','medical_notes_enc','SELECT')
    and not has_column_privilege('public.profiles','is_licensed_pharmacist','UPDATE'),
    'cashier can directly read encrypted customer fields or change a pharmacist license';
  v_checks := v_checks + 1;
  begin
    perform public.get_customer_sensitive(v_customer);
    raise exception 'cashier could read sensitive fields';
  exception when insufficient_privilege then null;
  end;
  v_checks := v_checks + 1;
  begin
    perform public.set_pharmacist_license(v_pharmacist,true,'PRC-TEST');
    raise exception 'cashier could assign a pharmacist license';
  exception when insufficient_privilege then null;
  end;
  v_checks := v_checks + 1;

  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_pharmacist,'role','authenticated','app_role','pharmacist','branch_id',v_branch
  )::text,true);
  insert into public.customer_allergies(customer_id,active_ingredient_id,reaction,severity,noted_by)
    values (v_customer,v_ingredient,'Synthetic reaction','moderate',v_pharmacist);
  assert exists (select 1 from public.customer_allergies where customer_id = v_customer and reaction = 'Synthetic reaction'),
    'pharmacist could not record and read an allergy';
  v_checks := v_checks + 1;
  perform public.set_customer_sensitive(v_customer,'SYNTHETIC-SENIOR','SYNTHETIC-PWD','Synthetic medical note');
  v_private := public.get_customer_sensitive(v_customer);
  assert v_private ->> 'senior_id' = 'SYNTHETIC-SENIOR' and v_private ->> 'pwd_id' = 'SYNTHETIC-PWD'
    and v_private ->> 'medical_notes' = 'Synthetic medical note',
    'pharmacist could not round-trip the protected fields';
  v_checks := v_checks + 1;
  assert (select count(*) from public.phi_access_logs where subject_id = v_customer and user_id = v_pharmacist) = 2,
    'sensitive read and write did not both record access';
  v_checks := v_checks + 1;

  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_cashier,'role','authenticated','app_role','cashier','branch_id',v_branch
  )::text,true);
  assert not exists (select 1 from public.customer_allergies where customer_id = v_customer)
    and not exists (select 1 from public.phi_access_logs where subject_id = v_customer),
    'cashier could read allergy details or access logs';
  v_checks := v_checks + 1;
  assert exists (select 1 from public.search_customers(v_term,20) as customer_match
    where customer_match.id = v_customer and customer_match.has_allergies
      and not (to_jsonb(customer_match) ? 'reaction')),
    'customer lookup did not expose only the allergy flag';
  v_checks := v_checks + 1;

  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_other_manager,'role','authenticated','app_role','manager','branch_id',v_other_branch
  )::text,true);
  begin
    perform public.set_pharmacist_license(v_pharmacist,true,'PRC-TEST');
    raise exception 'manager could change a foreign branch license';
  exception when insufficient_privilege then null;
  end;
  v_checks := v_checks + 1;
  assert not exists (select 1 from public.phi_access_logs where subject_id = v_customer),
    'manager could read another branch’s access log';
  v_checks := v_checks + 1;

  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_manager,'role','authenticated','app_role','manager','branch_id',v_branch
  )::text,true);
  perform public.set_pharmacist_license(v_pharmacist,true,'PRC-TEST');
  reset role;
  assert exists (select 1 from public.profiles where id = v_pharmacist
    and is_licensed_pharmacist and prc_license_no = 'PRC-TEST'),
    'manager could not set the pharmacist license';
  v_checks := v_checks + 1;
  assert exists (select 1 from public.customers where id = v_customer
    and senior_id_enc <> convert_to('SYNTHETIC-SENIOR','UTF8')
    and pwd_id_enc <> convert_to('SYNTHETIC-PWD','UTF8')
    and medical_notes_enc <> convert_to('Synthetic medical note','UTF8')),
    'customer data was not stored as ciphertext';
  v_checks := v_checks + 1;
  assert exists (select 1 from public.audit_logs where table_name = 'customers' and row_id = v_customer)
    and not exists (select 1 from public.audit_logs where table_name = 'customers' and row_id = v_customer
      and (coalesce(old_values,'{}') ?| array['senior_id_enc','pwd_id_enc','medical_notes_enc']
        or coalesce(new_values,'{}') ?| array['senior_id_enc','pwd_id_enc','medical_notes_enc'])),
    'customer audit is missing or includes encrypted field values';
  v_checks := v_checks + 1;

  insert into public.registers(branch_id,name) values (v_branch,'Fixture') returning id into v_register;
  insert into public.shifts(branch_id,register_id,cashier_id,opening_cash)
    values (v_branch,v_register,v_cashier,0) returning id into v_shift;
  insert into public.sales(branch_id,register_id,shift_id,cashier_id,receipt_no,subtotal,grand_total,amount_paid,idempotency_key,customer_id)
    values (v_branch,v_register,v_shift,v_cashier,'R-PHASE4-TEST',0,0,0,gen_random_uuid(),v_customer)
    returning id into v_sale;
  begin
    update public.sales set customer_id = gen_random_uuid() where id = v_sale;
    raise exception 'sale accepted a nonexistent customer';
  exception when foreign_key_violation then null;
  end;
  v_checks := v_checks + 1;
  raise exception 'PASS: % checks',v_checks;
end $$;
