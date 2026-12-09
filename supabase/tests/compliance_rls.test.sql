do $$
declare
  v_branch uuid := gen_random_uuid();
  v_other uuid := gen_random_uuid();
  v_cashier uuid := gen_random_uuid();
  v_pharmacist uuid := gen_random_uuid();
  v_manager uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
  v_customer uuid;
  v_prescriber uuid;
  v_ingredient uuid;
  v_product uuid := gen_random_uuid();
  v_register uuid;
  v_shift uuid;
  v_sale uuid;
  v_sale_item uuid;
  v_batch uuid;
  v_other_batch uuid;
  v_rx uuid;
  v_other_rx uuid;
  v_checks integer := 0;
begin
  insert into auth.users(id,email) values (v_cashier,v_cashier || '@example.invalid'),
    (v_pharmacist,v_pharmacist || '@example.invalid'), (v_manager,v_manager || '@example.invalid'),
    (v_owner,v_owner || '@example.invalid');
  insert into public.branches(id,code,name) values (v_branch,'AR-' || left(v_branch::text,8),'Compliance fixture'),
    (v_other,'AF-' || left(v_other::text,8),'Foreign compliance fixture');
  insert into public.profiles(id,branch_id,full_name) values (v_cashier,v_branch,'Cashier fixture'),
    (v_pharmacist,v_branch,'Pharmacist fixture'), (v_manager,v_branch,'Manager fixture'), (v_owner,v_other,'Owner fixture');
  insert into public.customers(name) values ('Synthetic compliance patient') returning id into v_customer;
  insert into public.prescribers(name,prc_license_no)
    values ('Synthetic compliance prescriber',gen_random_uuid()::text) returning id into v_prescriber;
  insert into public.active_ingredients(name) values ('Compliance fixture ' || v_customer) returning id into v_ingredient;
  insert into public.customer_allergies(customer_id,active_ingredient_id,severity,noted_by)
    values (v_customer,v_ingredient,'mild',v_pharmacist);
  insert into public.products(id,sku,brand_name,generic_name,rx_class,vat_type,selling_price)
    values (v_product,v_product::text,'Controlled access fixture','Synthetic','controlled','exempt',20);
  insert into public.batches(branch_id,product_id,batch_no,expiry_date,cost_price)
    values (v_branch,v_product,'COMPLIANCE',current_date+180,5) returning id into v_batch;
  insert into public.batches(branch_id,product_id,batch_no,expiry_date,cost_price)
    values (v_other,v_product,'COMPLIANCE-FOREIGN',current_date+180,5) returning id into v_other_batch;
  insert into public.stock_movements(branch_id,product_id,batch_id,type,quantity)
    values (v_branch,v_product,v_batch,'purchase',10), (v_other,v_product,v_other_batch,'purchase',10);
  insert into public.prescriptions(branch_id,rx_no,customer_id,prescriber_id,rx_date,rx_type,valid_until,created_by)
    values (v_branch,'RX-RLS-TEST',v_customer,v_prescriber,current_date,'controlled',current_date+10,v_cashier)
    returning id into v_rx;
  insert into public.prescriptions(branch_id,rx_no,customer_id,prescriber_id,rx_date,rx_type,valid_until,created_by)
    values (v_other,'RX-RLS-TEST',v_customer,v_prescriber,current_date,'controlled',current_date+10,v_owner)
    returning id into v_other_rx;
  insert into public.prescription_items(prescription_id,product_id,prescribed_qty) values
    (v_rx,v_product,1),(v_other_rx,v_product,1);
  insert into public.registers(branch_id,name) values (v_branch,'Compliance register') returning id into v_register;
  insert into public.shifts(branch_id,register_id,cashier_id,opening_cash)
    values (v_branch,v_register,v_cashier,0) returning id into v_shift;
  insert into public.sales(branch_id,register_id,shift_id,cashier_id,receipt_no,subtotal,grand_total,amount_paid,idempotency_key)
    values(v_branch,v_register,v_shift,v_cashier,'R-RLS-TEST',20,20,20,gen_random_uuid()) returning id into v_sale;
  insert into public.sale_items(sale_id,branch_id,product_id,batch_id,unit_name,conversion_factor,qty,base_qty,
    unit_price,line_gross,line_total,vat_type,cost_snapshot,product_name_snapshot)
    values(v_sale,v_branch,v_product,v_batch,'pc',1,1,1,20,20,20,'exempt',5,'Controlled access fixture') returning id into v_sale_item;
  insert into public.dispensing_logs(sale_item_id,pharmacist_id,counseling_done) values(v_sale_item,v_pharmacist,true);
  insert into public.phi_access_logs(user_id,branch_id,subject_type,subject_id,action)
    values(v_pharmacist,v_branch,'prescription',v_rx,'authorize_scan'),(v_owner,v_other,'prescription',v_other_rx,'authorize_scan');

  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_cashier,'role','authenticated','app_role','cashier','branch_id',v_branch
  )::text,true);
  set local role authenticated;
  assert not exists (select 1 from public.prescriptions where id = v_rx)
    and not exists (select 1 from public.prescription_items where prescription_id = v_rx)
    and not exists (select 1 from public.controlled_drug_register where product_id = v_product)
    and not exists (select 1 from public.dispensing_logs where sale_item_id = v_sale_item),
    'cashier could read restricted prescription or register data';
  v_checks := v_checks + 1;
  assert not exists (select 1 from public.customer_allergies where customer_id = v_customer)
    and not exists (select 1 from public.phi_access_logs where subject_id = v_rx)
    and not exists (select 1 from public.audit_logs where branch_id = v_branch),
    'cashier could read allergy or audit details';
  v_checks := v_checks + 1;

  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_pharmacist,'role','authenticated','app_role','pharmacist','branch_id',v_branch
  )::text,true);
  assert exists (select 1 from public.prescriptions where id = v_rx)
    and exists (select 1 from public.prescription_items where prescription_id = v_rx)
    and exists (select 1 from public.controlled_drug_register where product_id = v_product and branch_id = v_branch)
    and exists (select 1 from public.dispensing_logs where sale_item_id = v_sale_item)
    and exists (select 1 from public.customer_allergies where customer_id = v_customer)
    and exists (select 1 from public.phi_access_logs where subject_id = v_rx),
    'pharmacist was denied authorized clinical data';
  v_checks := v_checks + 1;
  assert not exists (select 1 from public.prescriptions where id = v_other_rx)
    and not exists (select 1 from public.controlled_drug_register where product_id = v_product and branch_id = v_other)
    and not exists (select 1 from public.phi_access_logs where subject_id = v_other_rx)
    and not exists (select 1 from public.audit_logs where branch_id = v_branch),
    'pharmacist read foreign clinical data or general audit logs';
  v_checks := v_checks + 1;

  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_manager,'role','authenticated','app_role','manager','branch_id',v_branch
  )::text,true);
  assert exists (select 1 from public.audit_logs where branch_id = v_branch and row_id = v_rx)
    and not exists (select 1 from public.audit_logs where branch_id = v_other),
    'manager audit access was not branch-scoped';
  v_checks := v_checks + 1;
  assert not has_table_privilege('public.prescriptions','INSERT,UPDATE,DELETE')
    and not has_table_privilege('public.controlled_drug_register','INSERT,UPDATE,DELETE')
    and not has_table_privilege('public.phi_access_logs','INSERT,UPDATE,DELETE'),
    'authenticated staff have direct writes on regulated records';
  v_checks := v_checks + 1;

  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_owner,'role','authenticated','app_role','owner'
  )::text,true);
  assert (select count(*) from public.prescriptions where id in (v_rx,v_other_rx)) = 2
    and (select count(*) from public.phi_access_logs where subject_id in (v_rx,v_other_rx)) = 2
    and (select count(*) from public.audit_logs where row_id in (v_rx,v_other_rx) and table_name = 'prescriptions') = 2,
    'owner could not read both branches';
  v_checks := v_checks + 1;
  reset role;
  raise exception 'PASS: % checks',v_checks;
end $$;
