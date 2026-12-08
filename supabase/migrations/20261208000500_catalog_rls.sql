do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'categories', 'manufacturers', 'active_ingredients', 'products', 'product_ingredients',
    'product_barcodes', 'product_units', 'product_relations'
  ] loop
    execute format('grant select on public.%I to authenticated', table_name);
    execute format('create policy catalog_read on public.%I for select to authenticated using (true)', table_name);
    execute format('create policy catalog_insert on public.%I for insert to authenticated
      with check ((select public.jwt_role()) in (''manager'', ''owner''))', table_name);
    execute format('create policy catalog_update on public.%I for update to authenticated
      using ((select public.jwt_role()) in (''manager'', ''owner''))
      with check ((select public.jwt_role()) in (''manager'', ''owner''))', table_name);
    if table_name <> 'products' then
      execute format('grant insert, update, delete on public.%I to authenticated', table_name);
      execute format('create policy catalog_delete on public.%I for delete to authenticated
        using ((select public.jwt_role()) in (''manager'', ''owner''))', table_name);
    end if;
  end loop;
end;
$$;

grant insert (sku, barcode, brand_name, generic_name, strength, dosage_form, pack_size,
  base_unit, category_id, manufacturer_id, rx_class, requires_pharmacist, is_cold_chain,
  reorder_level, reorder_qty, selling_price, vat_type, image_path, is_active)
on public.products to authenticated;

grant update (sku, barcode, brand_name, generic_name, strength, dosage_form, pack_size,
  base_unit, category_id, manufacturer_id, rx_class, requires_pharmacist, is_cold_chain,
  reorder_level, reorder_qty, selling_price, vat_type, image_path, is_active, deleted_at)
on public.products to authenticated;

create policy product_history_read on public.audit_logs
for select to authenticated using (
  table_name = 'products' and (select public.jwt_role()) = 'manager'
);
