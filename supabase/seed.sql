-- Local-only fixtures for the Phase 0 pgTAP access and concurrency tests.
insert into auth.users (
  id, instance_id, aud, role, email, encrypted_password,
  email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at
)
values (
  'a0000000-0000-4000-8000-000000000001',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'phase0-cashier@example.invalid', '',
  now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now()
)
on conflict (id) do nothing;

insert into public.branches (id, name, code)
values
  ('b0000000-0000-4000-8000-000000000001', 'Phase 0 Branch A', 'PHASE0-A'),
  ('b0000000-0000-4000-8000-000000000002', 'Phase 0 Branch B', 'PHASE0-B')
on conflict (id) do nothing;

insert into public.profiles (id, branch_id, full_name)
values (
  'a0000000-0000-4000-8000-000000000001',
  'b0000000-0000-4000-8000-000000000001',
  'Phase 0 Cashier'
)
on conflict (id) do nothing;

insert into public.user_roles (user_id, role, branch_id)
values (
  'a0000000-0000-4000-8000-000000000001',
  'cashier',
  'b0000000-0000-4000-8000-000000000001'
)
on conflict do nothing;

insert into public.checkout_spike_stock (branch_id, product_id, quantity)
values (
  'b0000000-0000-4000-8000-000000000001',
  'd0000000-0000-4000-8000-000000000001',
  1
)
on conflict (branch_id, product_id) do update set quantity = excluded.quantity;
