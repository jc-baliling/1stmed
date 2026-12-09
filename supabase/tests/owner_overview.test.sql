do $$
declare
  v_a uuid := gen_random_uuid();
  v_b uuid := gen_random_uuid();
  v_owner uuid := gen_random_uuid();
  v_manager uuid := gen_random_uuid();
  v_cashier uuid := gen_random_uuid();
  v_product uuid := gen_random_uuid();
  v_customer uuid;
  v_batch uuid;
  v_reg_a uuid;
  v_reg_b uuid;
  v_shift_a uuid;
  v_shift_b uuid;
  v_sale uuid := gen_random_uuid();
  v_second uuid := gen_random_uuid();
  v_prev uuid := gen_random_uuid();
  v_from timestamptz := '2093-08-21 00:00:00+08';
  v_to timestamptz := '2093-08-22 00:00:00+08';
  v_result jsonb;
  v_checks integer := 0;
begin
  insert into auth.users(id,email) values
    (v_owner,v_owner || '@example.invalid'), (v_manager,v_manager || '@example.invalid'),
    (v_cashier,v_cashier || '@example.invalid');
  insert into public.branches(id,code,name,timezone) values
    (v_a,'OV-' || left(v_a::text,8),'Overview A','Asia/Manila'),
    (v_b,'OV-' || left(v_b::text,8),'Overview B','Asia/Manila');
  insert into public.profiles(id,branch_id,full_name) values
    (v_owner,v_a,'Overview owner'), (v_manager,v_a,'Test cashier A'), (v_cashier,v_b,'Test cashier B');
  insert into public.user_roles(user_id,role,branch_id) values
    (v_owner,'owner',null), (v_manager,'manager',v_a), (v_cashier,'cashier',v_b);
  insert into public.registers(branch_id,name) values(v_a,'Overview A') returning id into v_reg_a;
  insert into public.registers(branch_id,name) values(v_b,'Overview B') returning id into v_reg_b;
  insert into public.shifts(branch_id,register_id,cashier_id,opening_cash)
    values(v_a,v_reg_a,v_manager,0) returning id into v_shift_a;
  insert into public.shifts(branch_id,register_id,cashier_id,opening_cash)
    values(v_b,v_reg_b,v_cashier,0) returning id into v_shift_b;
  insert into public.customers(name) values('Overview private patient fixture') returning id into v_customer;
  insert into public.products(id,sku,brand_name,generic_name,selling_price,vat_type,rx_class,reorder_level)
    values(v_product,v_product::text,'Overview fixture','Synthetic',112,'vatable','otc',2);
  insert into public.batches(branch_id,product_id,batch_no,expiry_date,cost_price)
    values(v_a,v_product,'OVERVIEW',(now() at time zone 'Asia/Manila')::date + 60,35)
    returning id into v_batch;
  insert into public.stock_movements(branch_id,product_id,batch_id,type,quantity)
    values(v_a,v_product,v_batch,'purchase',2);

  insert into public.sales(id,branch_id,register_id,shift_id,cashier_id,customer_id,receipt_no,
    status,subtotal,grand_total,amount_paid,idempotency_key,completed_at)
  values
    (v_sale,v_a,v_reg_a,v_shift_a,v_manager,v_customer,'OV-REFUND','partially_refunded',224,224,224,gen_random_uuid(),v_from + interval '23 hours 30 minutes'),
    (v_second,v_b,v_reg_b,v_shift_b,v_cashier,null,'OV-OTHER','completed',80,80,80,gen_random_uuid(),v_from + interval '8 hours'),
    (v_prev,v_a,v_reg_a,v_shift_a,v_manager,null,'OV-PREV','completed',112,112,112,gen_random_uuid(),v_from - interval '30 minutes'),
    (gen_random_uuid(),v_a,v_reg_a,v_shift_a,v_manager,null,'OV-VOID','voided',99,99,99,gen_random_uuid(),v_from + interval '1 hour'),
    (gen_random_uuid(),v_a,v_reg_a,v_shift_a,v_manager,null,'OV-FULL','refunded',50,50,50,gen_random_uuid(),v_from + interval '2 hours'),
    (gen_random_uuid(),v_a,v_reg_a,v_shift_a,v_manager,null,'OV-BOUNDARY','completed',90,90,90,gen_random_uuid(),v_to);
  insert into public.sale_items(sale_id,branch_id,product_id,batch_id,unit_name,conversion_factor,
    qty,base_qty,unit_price,line_gross,line_total,vat_amount,vat_type,cost_snapshot,product_name_snapshot)
  values
    (v_sale,v_a,v_product,v_batch,'pc',1,2,2,112,224,224,24,'vatable',35,'Overview fixture'),
    (v_prev,v_a,v_product,v_batch,'pc',1,1,1,112,112,112,12,'vatable',30,'Overview fixture');
  insert into public.payments(sale_id,branch_id,shift_id,method,amount,tendered,reference_no)
    values(v_sale,v_a,v_shift_a,'cash',112,112,null), (v_sale,v_a,v_shift_a,'card',112,null,'TEST');
  insert into public.refunds(sale_id,branch_id,shift_id,refund_no,reason,method,amount,approved_by,created_by,created_at)
    values(v_sale,v_a,v_shift_a,'OV-RET','Synthetic refund','cash',56,v_manager,v_manager,v_to);

  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_owner,'role','authenticated',
    'app_role','owner','branch_id',v_a)::text,true);
  set local role authenticated;
  v_result := public.owner_overview(p_branch_id => v_a, p_from => v_from, p_to => v_to);
  assert (v_result #>> '{kpis,sales}')::numeric = 168
    and (v_result #>> '{kpis,transactions}')::integer = 1
    and (v_result #>> '{kpis,avg_basket}')::numeric = 168, 'Current net sales, transaction or basket mismatch';
  v_checks := v_checks + 1;
  assert (v_result #>> '{kpis,sales_prev}')::numeric = 112
    and (v_result #>> '{kpis,transactions_prev}')::integer = 1
    and (v_result #>> '{kpis,avg_basket_prev}')::numeric = 112, 'Previous period KPI mismatch';
  v_checks := v_checks + 1;
  assert (v_result #>> '{kpis,gross_margin_pct}')::numeric = 65
    and (v_result #>> '{kpis,gross_margin_pct_prev}')::numeric = 70, 'Gross margin mismatch';
  v_checks := v_checks + 1;
  assert (v_result #>> '{period,compare_from}')::timestamptz = v_from - interval '24 hours'
    and (v_result #>> '{period,compare_to}')::timestamptz = v_from, 'Comparison boundary mismatch';
  v_checks := v_checks + 1;
  assert jsonb_array_length(v_result -> 'hourly') = 16
    and (v_result #>> '{hourly,15,hour}')::integer = 23
    and (v_result #>> '{hourly,15,sales}')::numeric = 168, 'Manila hour or net hourly amount mismatch';
  v_checks := v_checks + 1;
  assert jsonb_array_length(v_result -> 'payment_mix') = 2
    and (v_result #>> '{payment_mix,0,amount}')::numeric = 112
    and (v_result #>> '{payment_mix,1,pct}')::numeric = 50, 'Mixed payment totals mismatch';
  v_checks := v_checks + 1;
  assert (v_result #>> '{top_products,0,units}')::integer = 2
    and (v_result #>> '{top_products,0,revenue}')::numeric = 224
    and (v_result #>> '{recent_sales,0,items}')::integer = 2
    and jsonb_array_length(v_result -> 'recent_sales') = 1, 'Product and receipt totals mismatch';
  v_checks := v_checks + 1;
  assert (v_result #>> '{attention,expiring_90,batches}')::integer = 1
    and (v_result #>> '{attention,expiring_90,cost_value}')::numeric = 70
    and (v_result #>> '{attention,open_shifts}')::integer = 1, 'Attention summary mismatch';
  v_checks := v_checks + 1;
  assert not ((v_result #> '{recent_sales,0}') ?| array['customer_id','customer_name','rx_no','prescription_id'])
    and position('Overview private patient fixture' in v_result::text) = 0
    and position(v_customer::text in v_result::text) = 0, 'Customer or prescription details were exposed';
  v_checks := v_checks + 1;
  assert (public.owner_overview(p_from => v_from,p_to => v_to) #>> '{kpis,sales}')::numeric = 248,
    'Owner default scope omitted a branch';
  v_checks := v_checks + 1;
  assert (public.owner_overview(p_from => v_from,p_to => v_to,p_branch_id => v_b) #>> '{kpis,sales}')::numeric = 80,
    'Owner branch selection did not filter';
  v_checks := v_checks + 1;
  v_result := public.owner_overview(p_from => v_to + interval '24 hours',
    p_to => v_to + interval '48 hours',p_branch_id => v_b);
  assert (v_result #>> '{kpis,sales}')::numeric = 0
    and (v_result #>> '{kpis,avg_basket}')::numeric = 0
    and jsonb_array_length(v_result -> 'hourly') = 13
    and v_result -> 'recent_sales' = '[]'::jsonb, 'No-sales period returned invalid totals or chart data';
  v_checks := v_checks + 1;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_manager,'role','authenticated',
    'app_role','manager','branch_id',v_a)::text,true);
  v_result := public.owner_overview(p_branch_id => v_b,p_from => v_from,p_to => v_to);
  assert (v_result #>> '{kpis,sales}')::numeric = 168
    and not ((v_result -> 'kpis') ?| array['gross_margin_pct','gross_margin_pct_prev'])
    and not ((v_result #> '{attention,expiring_90}') ? 'cost_value'), 'Manager scope or cost redaction mismatch';
  v_checks := v_checks + 1;

  perform set_config('request.jwt.claims',jsonb_build_object('sub',v_cashier,'role','authenticated',
    'app_role','cashier','branch_id',v_b)::text,true);
  begin
    perform public.owner_overview(p_from => v_from,p_to => v_to);
    raise exception 'Cashier could request the owner overview';
  exception when insufficient_privilege then
    assert sqlerrm = 'forbidden';
  end;
  v_checks := v_checks + 1;
  raise exception 'PASS: % checks', v_checks;
end $$;
