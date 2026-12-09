do $$
declare
  v_branch uuid := gen_random_uuid();
  v_foreign uuid := gen_random_uuid();
  v_manager uuid := gen_random_uuid();
  v_clerk uuid := gen_random_uuid();
  v_product uuid := gen_random_uuid();
  v_opening uuid := gen_random_uuid();
  v_batch uuid;
  v_opening_batch uuid;
  v_receipt_move uuid;
  v_adjust_move uuid;
  v_writeoff_move uuid;
  v_transfer uuid;
  v_checks integer := 0;
begin
  insert into auth.users(id,email) values
    (v_manager,v_manager || '@example.invalid'), (v_clerk,v_clerk || '@example.invalid');
  insert into public.branches(id,code,name,timezone) values
    (v_branch,'CRA-' || left(v_branch::text,8),'Register fixture','Asia/Manila'),
    (v_foreign,'CRB-' || left(v_foreign::text,8),'Foreign register fixture','Asia/Manila');
  insert into public.profiles(id,branch_id,full_name) values
    (v_manager,v_branch,'Manager fixture'), (v_clerk,v_branch,'Clerk fixture');
  insert into public.products(id,sku,brand_name,generic_name,selling_price,vat_type,rx_class) values
    (v_product,v_product::text,'Controlled fixture','Synthetic',10,'exempt','controlled'),
    (v_opening,v_opening::text,'Opening fixture','Synthetic',10,'exempt','otc');
  insert into public.batches(branch_id,product_id,batch_no,expiry_date,cost_price)
    values (v_branch,v_product,'CR-RECEIPT',current_date+180,5) returning id into v_batch;
  insert into public.batches(branch_id,product_id,batch_no,expiry_date,cost_price)
    values (v_branch,v_opening,'CR-OPENING',current_date+180,5) returning id into v_opening_batch;
  insert into public.stock_movements(branch_id,product_id,batch_id,type,quantity)
    values (v_branch,v_opening,v_opening_batch,'purchase',7);
  update public.products set rx_class = 'controlled' where id = v_opening;
  perform public._seed_controlled_opening_balances();
  perform public._seed_controlled_opening_balances();
  assert exists (select 1 from public.controlled_drug_register where branch_id = v_branch and product_id = v_opening
    and entry_type = 'opening_balance' and seq = 1 and quantity = 7 and balance_after = 7)
    and (select count(*) from public.controlled_drug_register where branch_id = v_branch and product_id = v_opening) = 1,
    'opening balances were missing or duplicated';
  v_checks := v_checks + 1;

  insert into public.stock_movements(branch_id,product_id,batch_id,type,quantity)
    values (v_branch,v_product,v_batch,'purchase',12) returning id into v_receipt_move;
  assert exists (select 1 from public.controlled_drug_register where stock_movement_id = v_receipt_move
    and entry_type = 'receipt' and seq = 1 and balance_after = 12),
    'purchase ledger movement did not create a controlled receipt';
  v_checks := v_checks + 1;

  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_clerk,'role','authenticated','app_role','inventory_clerk','branch_id',v_branch
  )::text,true);
  set local role authenticated;
  begin
    perform public.adjust_stock(v_batch,-1,'adjustment','Synthetic correction');
    raise exception 'clerk adjusted controlled stock';
  exception when insufficient_privilege then
    assert sqlerrm = 'controlled_requires_manager', 'wrong controlled adjustment error';
  end;
  v_checks := v_checks + 1;
  assert not exists (select 1 from public.controlled_drug_register where product_id = v_product)
    and not exists (select 1 from public.controlled_balances where product_id = v_product),
    'inventory clerk could see controlled register data';
  v_checks := v_checks + 1;

  perform set_config('request.jwt.claims',jsonb_build_object(
    'sub',v_manager,'role','authenticated','app_role','manager','branch_id',v_branch
  )::text,true);
  v_adjust_move := public.adjust_stock(v_batch,-2,'adjustment','Synthetic correction');
  v_writeoff_move := public.adjust_stock(v_batch,-3,'damage','Synthetic damage');
  assert exists (select 1 from public.controlled_drug_register where stock_movement_id = v_adjust_move
    and entry_type = 'adjustment' and quantity = -2 and balance_after = 10)
    and exists (select 1 from public.controlled_drug_register where stock_movement_id = v_writeoff_move
      and entry_type = 'writeoff' and quantity = -3 and balance_after = 7),
    'controlled adjustments and write-offs did not reconcile';
  v_checks := v_checks + 1;
  v_transfer := public.transfer_stock(v_foreign,jsonb_build_array(jsonb_build_object('batch_id',v_batch,'quantity',2)),
    'Synthetic transfer');
  assert exists (select 1 from public.controlled_drug_register where branch_id = v_branch and product_id = v_product
    and entry_type = 'transfer_out' and quantity = -2 and balance_after = 5)
    and not exists (select 1 from public.controlled_drug_register where branch_id = v_foreign and product_id = v_product),
    'transfer out failed or exposed the receiving branch';
  v_checks := v_checks + 1;
  assert exists (select 1 from public.v_controlled_register where stock_movement_id = v_receipt_move
    and brand_name = 'Controlled fixture')
    and not has_table_privilege('public.controlled_drug_register','INSERT,UPDATE,DELETE,TRUNCATE'),
    'register view or direct write protection is incorrect';
  v_checks := v_checks + 1;
  reset role;
  assert exists (select 1 from public.controlled_drug_register register
    join public.stock_movements movement on movement.id = register.stock_movement_id
    where register.branch_id = v_foreign and register.product_id = v_product
      and register.entry_type = 'transfer_in' and register.balance_after = 2 and movement.reference_id = v_transfer),
    'receiving branch did not get a matching transfer-in';
  v_checks := v_checks + 1;
  begin
    update public.controlled_drug_register set notes = 'Mutation' where stock_movement_id = v_receipt_move;
    raise exception 'controlled register could be updated';
  exception when raise_exception then
    assert sqlerrm = 'ledger_is_append_only', 'unexpected controlled ledger update error';
  end;
  v_checks := v_checks + 1;
  begin
    delete from public.controlled_drug_register where stock_movement_id = v_receipt_move;
    raise exception 'controlled register could be deleted';
  exception when raise_exception then
    assert sqlerrm = 'ledger_is_append_only', 'unexpected controlled ledger delete error';
  end;
  v_checks := v_checks + 1;

  -- A4 writes dispense rows with patient and prescription context.
  begin
    insert into public.stock_movements(branch_id,product_id,batch_id,type,quantity)
      values (v_branch,v_product,v_batch,'sale',-1);
    assert not exists (select 1 from public.controlled_drug_register where product_id = v_product and entry_type = 'dispense'),
      'generic movement trigger created an uncontextualized dispense entry';
    raise exception 'rollback_controlled_sale_fixture';
  exception when raise_exception then
    assert sqlerrm = 'rollback_controlled_sale_fixture', 'unexpected fixture error';
  end;
  v_checks := v_checks + 1;
  assert not exists (select 1 from public.check_controlled_integrity() mismatch
    where mismatch.product_id in (v_product,v_opening)),
    'controlled stock and the running register disagree';
  v_checks := v_checks + 1;
  assert not exists (select 1 from public.check_stock_integrity() mismatch
    join public.batches batch on batch.id = mismatch.batch_id where batch.product_id in (v_product,v_opening)),
    'controlled operations damaged the stock ledger';
  v_checks := v_checks + 1;
  raise exception 'PASS: % checks',v_checks;
end $$;
