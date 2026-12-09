do $$
declare
  v_branch uuid := gen_random_uuid();
  v_user uuid := gen_random_uuid();
  v_vat uuid := gen_random_uuid();
  v_exempt uuid := gen_random_uuid();
  v_round uuid := gen_random_uuid();
  v_box uuid := gen_random_uuid();
  v_ineligible uuid := gen_random_uuid();
  v_zero uuid := gen_random_uuid();
  v_unit uuid;
  v_a jsonb;
  v_b jsonb;
  v_senior jsonb := '[{"type":"senior","id_no":"TEST"}]';
  v_result jsonb;
  v_case record;
  v_expected numeric[];
  v_actual numeric[];
  v_checks int := 0;
begin
  insert into auth.users (id, email) values (v_user, v_user || '@example.invalid');
  insert into public.branches (id, code, name) values
    (v_branch, 'PX-' || left(v_branch::text, 8), 'Pricing fixture');
  insert into public.settings (branch_id, key, value) values
    (v_branch, 'vat_rate', '12'), (v_branch, 'prices_include_vat', 'true'),
    (v_branch, 'senior_pwd', '{"enabled":true,"rate":20,"vat_exempt":true}'),
    (v_branch, 'manual_discount_caps', '{"cashier":5,"pharmacist":5,"manager":20,"owner":100}');
  insert into public.products (id, sku, brand_name, generic_name, selling_price, vat_type, rx_class, senior_pwd_eligible) values
    (v_vat, v_vat::text, 'VAT fixture', 'Fixture', 112, 'vatable', 'otc', true),
    (v_exempt, v_exempt::text, 'Exempt fixture', 'Fixture', 50, 'exempt', 'otc', true),
    (v_round, v_round::text, 'Rounding fixture', 'Fixture', 33.33, 'vatable', 'otc', true),
    (v_box, v_box::text, 'Box fixture', 'Fixture', 10, 'vatable', 'otc', true),
    (v_ineligible, v_ineligible::text, 'Ineligible fixture', 'Fixture', 112, 'vatable', 'otc', false),
    (v_zero, v_zero::text, 'Zero fixture', 'Fixture', 50, 'zero', 'otc', true);
  insert into public.product_units (product_id, unit_name, conversion_factor, price)
    values (v_box, 'Box', 10, 95) returning id into v_unit;
  v_a := jsonb_build_object('product_id', v_vat, 'qty', 1);
  v_b := jsonb_build_object('product_id', v_exempt, 'qty', 2);

  perform set_config('request.jwt.claims', jsonb_build_object(
    'sub', v_user, 'role', 'authenticated', 'app_role', 'manager', 'branch_id', v_branch
  )::text, true);
  set local role authenticated;
  for v_case in
    select * from (values
      (1, jsonb_build_array(v_a), '[]'::jsonb, array[112,0,0,100,0,0,12,112]::numeric[]),
      (2, jsonb_build_array(v_b), '[]', array[100,0,0,0,100,0,0,100]::numeric[]),
      (3, jsonb_build_array(v_a,v_b), '[]', array[212,0,0,100,100,0,12,212]::numeric[]),
      (4, jsonb_build_array(v_a), v_senior, array[112,12,20,0,100,0,0,80]::numeric[]),
      (5, jsonb_build_array(v_b || '{"qty":1}'), v_senior, array[50,0,10,0,50,0,0,40]::numeric[]),
      (6, jsonb_build_array(v_a || '{"manual_discount":{"type":"percent","value":10}}'), '[]', array[112,0,11.20,90,0,0,10.80,100.80]::numeric[]),
      (7, jsonb_build_array(jsonb_build_object('product_id',v_round,'qty',3)), '[]', array[99.99,0,0,89.28,0,0,10.71,99.99]::numeric[]),
      (8, jsonb_build_array(jsonb_build_object('product_id',v_box,'unit_id',v_unit,'qty',1)), '[]', array[95,0,0,84.82,0,0,10.18,95]::numeric[]),
      (9, jsonb_build_array(jsonb_build_object('product_id',v_ineligible,'qty',1)), v_senior, array[112,0,0,100,0,0,12,112]::numeric[]),
      (10, jsonb_build_array(jsonb_build_object('product_id',v_zero,'qty',1)), v_senior, array[50,0,10,0,50,0,0,40]::numeric[])
    ) as cases(case_no, items, discounts, amounts)
  loop
    v_result := public.preview_cart(jsonb_build_object('items', v_case.items, 'discounts', v_case.discounts));
    select array_agg((v_result -> 'totals' ->> field)::numeric order by position)
    into v_actual from unnest(array[
      'subtotal','vat_exemption_amount','discount_total','vatable_sales',
      'vat_exempt_sales','zero_rated_sales','vat_amount','grand_total'
    ]) with ordinality as fields(field, position);
    v_expected := v_case.amounts;
    assert v_actual = v_expected, format('case %s expected %s, got %s', v_case.case_no, v_expected, v_actual);
    v_checks := v_checks + 1;
    assert v_actual[8] = (select sum((line ->> 'line_total')::numeric) from jsonb_array_elements(v_result -> 'lines') line),
      format('case %s grand total does not match the line totals', v_case.case_no);
    v_checks := v_checks + 1;
    if v_case.case_no = 8 then
      assert (v_result #>> '{lines,0,base_qty}')::int = 10, 'box must require 10 base units';
      v_checks := v_checks + 1;
    end if;
  end loop;
  assert not has_function_privilege('public._price_cart(uuid,text,jsonb)', 'EXECUTE'),
    'authenticated can call internal pricing directly';
  v_checks := v_checks + 1;
  reset role;
  raise exception 'PASS: % checks', v_checks;
end $$;
