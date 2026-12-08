insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('product-images', 'product-images', true, 2097152,
  array['image/jpeg', 'image/png', 'image/webp']);

create policy product_images_public_read on storage.objects for select
using (bucket_id = 'product-images');

create policy product_images_insert on storage.objects for insert to authenticated
with check (
  bucket_id = 'product-images'
  and (select public.jwt_role()) in ('manager', 'owner')
  and name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[^/]+$'
  and exists (select 1 from public.products p where p.id::text = split_part(name, '/', 1))
);

create policy product_images_update on storage.objects for update to authenticated
using (bucket_id = 'product-images' and (select public.jwt_role()) in ('manager', 'owner'))
with check (
  bucket_id = 'product-images'
  and (select public.jwt_role()) in ('manager', 'owner')
  and name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[^/]+$'
  and exists (select 1 from public.products p where p.id::text = split_part(name, '/', 1))
);

create policy product_images_delete on storage.objects for delete to authenticated
using (bucket_id = 'product-images' and (select public.jwt_role()) in ('manager', 'owner'));
