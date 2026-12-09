begin;

drop policy if exists rx_scan_upload on storage.objects;
create policy rx_scan_upload on storage.objects for insert to authenticated with check (
  bucket_id = 'rx-scans' and owner_id = (select auth.uid()::text)
  and (select public.jwt_role()) in ('cashier','pharmacist','manager','owner')
  and objects.name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9]{4}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(jpg|jpeg|png|webp|pdf)$'
  and ((select public.jwt_role()) = 'owner' or split_part(objects.name,'/',1) = (select public.jwt_branch()::text))
  and exists (
    select 1 from public.branches branch
    where branch.id::text = split_part(objects.name,'/',1) and branch.is_active
  )
);

drop policy if exists rx_scan_upload_scope on storage.objects;
create policy rx_scan_upload_scope on storage.objects as restrictive for insert to public with check (
  bucket_id <> 'rx-scans' or (
    owner_id = (select auth.uid()::text) and (select public.jwt_role()) in ('cashier','pharmacist','manager','owner')
    and objects.name ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/[0-9]{4}/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(jpg|jpeg|png|webp|pdf)$'
    and ((select public.jwt_role()) = 'owner' or split_part(objects.name,'/',1) = (select public.jwt_branch()::text))
    and exists (
      select 1 from public.branches branch
      where branch.id::text = split_part(objects.name,'/',1) and branch.is_active
    )
  )
);

commit;
