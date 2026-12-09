do $$
declare
  v_table text;
  v_checks integer := 0;
begin
  foreach v_table in array array[
    'suppliers', 'purchase_orders', 'purchase_order_items', 'goods_receipts',
    'goods_receipt_items', 'supplier_invoices', 'supplier_payments'
  ] loop
    assert exists (
      select 1 from pg_catalog.pg_class
      where oid = to_regclass('public.' || v_table) and relrowsecurity
    ), format('%s must exist with row-level security enabled', v_table);
    v_checks := v_checks + 1;

    assert not has_table_privilege('anon', 'public.' || v_table, 'SELECT, INSERT, UPDATE, DELETE'),
      format('anonymous role has access to %s', v_table);
    v_checks := v_checks + 1;
  end loop;

  assert not has_table_privilege('authenticated', 'public.goods_receipts', 'INSERT, UPDATE, DELETE')
    and not has_table_privilege('authenticated', 'public.goods_receipt_items', 'INSERT, UPDATE, DELETE')
    and not has_table_privilege('authenticated', 'public.supplier_invoices', 'INSERT, UPDATE, DELETE'),
    'receipt and invoice writes must be RPC-only';
  v_checks := v_checks + 1;

  raise exception 'PASS: % checks', v_checks;
end $$;
