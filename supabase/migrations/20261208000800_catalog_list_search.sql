create function public.search_products(
  q text, lim integer, p_offset integer, p_category uuid, p_rx_class text, p_status text
)
returns table (
  id uuid, sku text, brand_name text, generic_name text, strength text, dosage_form text,
  category_name text, rx_class text, selling_price numeric, on_hand bigint, is_active boolean
)
language sql stable security invoker
set search_path = ''
as $$
  with query as (select coalesce(btrim(q), '') as term)
  select p.id, p.sku, p.brand_name, p.generic_name, p.strength, p.dosage_form,
    c.name, p.rx_class, p.selling_price, null::bigint, p.is_active
  from public.products p
  left join public.categories c on c.id = p.category_id
  cross join query
  cross join lateral (
    select p.sku = query.term or coalesce(p.barcode = query.term, false) or exists (
      select 1 from public.product_barcodes b
      where b.product_id = p.id and b.barcode = query.term
    ) as exact,
    p.brand_name || ' ' || p.generic_name as product_name
  ) ranked
  where p.deleted_at is null
    and (p_category is null or p.category_id = p_category)
    and (p_rx_class is null or p.rx_class = p_rx_class)
    and (p_status = 'all' or p.is_active = (p_status = 'active'))
    and (
      query.term = '' or ranked.exact
      or position(lower(query.term) in lower(ranked.product_name)) > 0
      or ranked.product_name operator(extensions.%) query.term
    )
  order by ranked.exact desc,
    extensions.similarity(ranked.product_name, query.term) desc, p.brand_name, p.sku
  limit greatest(1, least(coalesce(lim, 31), 200))
  offset greatest(0, coalesce(p_offset, 0));
$$;

revoke all on function public.search_products(text, integer, integer, uuid, text, text)
from public, anon;
grant execute on function public.search_products(text, integer, integer, uuid, text, text)
to authenticated;
