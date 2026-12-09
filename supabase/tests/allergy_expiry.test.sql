do $$
declare
  v_branch uuid := gen_random_uuid();
  v_cashier uuid := gen_random_uuid();
  v_pharmacist uuid := gen_random_uuid();
  v_product uuid := gen_random_uuid();
  v_customer uuid;
  v_other_customer uuid;
  v_ingredient uuid;
  v_batch uuid;
  v_register uuid;
  v_key uuid := gen_random_uuid();
  v_sale uuid;
  v_payload jsonb;
  v_result jsonb;
  v_checks integer := 0;
begin
  insert into auth.users(id,email) values (v_cashier,v_cashier || '@example.invalid'), (v_pharmacist,v_pharmacist || '@example.invalid');
  insert into public.branches(id,code,name,timezone)
    values (v_branch,'AE-' || left(v_branch::text,8),'Allergy expiry fixture','Asia/Manila');
  insert into public.profiles(id,branch_id,full_name) values
    (v_cashier,v_branch,'Cashier fixture'), (v_pharmacist,v_branch,'Pharmacist fixture');
  insert into public.settings(branch_id,key,value) values (v_branch,'near_expiry_days','90');
  insert into public.registers(branch_id,name) values (v_branch,'Allergy fixture') returning id into v_register;
  insert into public.customers(name) values ('Synthetic allergy patient') returning id into v_customer;
  insert into public.customers(name) values ('Synthetic patient without allergy') returning id into v_other_customer;
  insert into public.active_ingredients(name) values ('Allergy and expiry fixture ' || v_customer) returning id into v_ingredient;
  insert into public.products(id,sku,brand_name,generic_name,selling_price,vat_type,rx_class)
    values (v_product,v_product::text,'Allergy product fixture','Synthetic',10,'exempt','otc');
  insert into public.product_ingredients(product_id,active_ingredient_id) values(v_product,v_ingredient);
  insert into public.customer_allergies(customer_id,active_ingredient_id,severity,reaction,noted_by)
    values (v_customer,v_ingredient,'moderate','Synthetic reaction',v_pharmacist);
  insert into public.batches(branch_id,product_id,batch_no,expiry_date,cost_price)
    values (v_branch,v_product,'NEAR-EXPIRY',(now() at time zone 'Asia/Manila')::date+12,5) returning id into v_batch;
  insert into public.stock_movements(branch_id,product_id,batch_id,type,quantity)
    values (v_branch,v_product,v_batch,'purchase',5);
  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_cashier,'role','authenticated','app_role','cashier','branch_id',v_branch
  )::text,true);
  set local role authenticated;
  perform public.open_shift(v_register,0);

  v_payload := jsonb_build_object(
    'customer_id',v_customer,'items',jsonb_build_array(jsonb_build_object('product_id',v_product,'qty',1)),
    'payments','[{"method":"cash","amount":10,"tendered":10}]'::jsonb
  );
  v_result := public.preview_cart(v_payload);
  assert v_result -> 'warnings' @> '[{"code":"allergy","severity":"moderate"},{"code":"near_expiry"}]'::jsonb
    and not exists (select 1 from jsonb_array_elements(v_result -> 'warnings') warning(value) where warning.value ? 'reaction'),
    'preview did not present the allergen and expiry warnings without reaction text';
  v_checks := v_checks + 1;
  v_result := public.preview_cart(jsonb_set(v_payload,'{customer_id}',to_jsonb(v_other_customer)));
  assert not ((v_result -> 'warnings') @> '[{"code":"allergy"}]'::jsonb),
    'customer without an ingredient overlap received an allergy warning';
  v_checks := v_checks + 1;
  begin
    perform public.checkout_sale(v_payload,v_key,v_register);
    raise exception 'checkout accepted an unacknowledged allergy';
  exception when raise_exception then
    assert sqlerrm = 'allergy_unacknowledged','wrong missing allergy acknowledgment error';
  end;
  v_checks := v_checks + 1;
  v_payload := jsonb_set(v_payload,'{items,0,allergy_ack}','{"reason":"Synthetic acknowledgment"}');
  begin
    perform public.checkout_sale(v_payload,v_key,v_register);
    raise exception 'checkout accepted an unacknowledged near-expiry batch';
  exception when raise_exception then
    assert sqlerrm = 'near_expiry_unacknowledged','wrong near-expiry acknowledgment error';
  end;
  v_checks := v_checks + 1;
  assert not exists (select 1 from public.sales where idempotency_key = v_key)
    and (select quantity from public.stock_levels where batch_id = v_batch) = 5,
    'failed acknowledgment consumed stock or created a sale';
  v_checks := v_checks + 1;
  v_result := public.checkout_sale(jsonb_set(v_payload,'{items,0,near_expiry_ack}','true'),v_key,v_register);
  v_sale := (v_result ->> 'sale_id')::uuid;
  assert v_result -> 'warnings' @> '[{"code":"allergy"},{"code":"near_expiry"}]'::jsonb
    and not exists (select 1 from public.dispensing_logs log
      join public.sale_items item on item.id = log.sale_item_id where item.sale_id = v_sale),
    'checkout did not retain warnings or exposed the clinical record to a cashier';
  v_checks := v_checks + 1;
  reset role;
  assert exists (select 1 from public.dispensing_logs log
    join public.sale_items item on item.id = log.sale_item_id where item.sale_id = v_sale
    and log.allergy_ack_reason = 'Synthetic acknowledgment' and log.acknowledged_by = v_cashier and log.pharmacist_id is null),
    'OTC allergy acknowledgment was not recorded with the correct staff attribution';
  v_checks := v_checks + 1;
  assert not exists (select 1 from public.check_stock_integrity() where batch_id = v_batch),
    'allergy and expiry flow left the stock ledger inconsistent';
  v_checks := v_checks + 1;
  raise exception 'PASS: % checks',v_checks;
end $$;
