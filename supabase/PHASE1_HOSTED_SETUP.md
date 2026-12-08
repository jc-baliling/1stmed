# Phase 1 hosted Supabase setup

This project uses invite-only Supabase Auth. There is no public sign-up flow.

## Apply the migration

1. Confirm the Phase 0 schema is present in the hosted project, including `checkout_spike_stock`.
2. Open `20261208000200_phase1_foundation.sql` in the Supabase SQL Editor and run only the SQL from that file once.
3. In **Authentication → Hooks**, enable **Custom Access Token** and select `public.custom_access_token_hook`.
4. In **Authentication → URL Configuration**, set the local/deployed site URL and allow-list its `/auth/callback` URL for invite redirects.
5. Keep `supabase/seed.sql` local. It contains development fixtures and should not be run on the hosted project.

The Phase 0 migration was initially applied through the SQL Editor, so it may not be recorded in the Supabase CLI migration history. Do not run `supabase db push` until both manually applied migration versions are reconciled with the remote migration history. The Phase 1 pgTAP file is intended for a local/test database, not the live pharmacy database.

## Bootstrap the first owner

The first owner must be created once from the Supabase Dashboard because the app only lets an existing owner invite staff.

1. In **Authentication → Users**, invite or create the first owner account. Public sign-up remains disabled.
2. Create the pharmacy's real first branch in SQL Editor. Replace the sample values with the owner's actual branch details:

   ```sql
   insert into public.branches (name, code, timezone)
   values ('YOUR PHARMACY NAME', 'YOUR-BRANCH-CODE', 'Asia/Manila')
   returning id;
   ```

3. Use the Auth user's UUID and the returned branch UUID below:

   ```sql
   insert into public.profiles (id, branch_id, full_name, is_active)
   values ('AUTH_USER_UUID', 'BRANCH_UUID', 'OWNER FULL NAME', true)
   on conflict (id) do update
     set branch_id = excluded.branch_id,
         full_name = excluded.full_name,
         is_active = true;

   insert into public.user_roles (user_id, role, branch_id)
   values ('AUTH_USER_UUID', 'owner', null)
   on conflict on constraint user_roles_assignment_unique do nothing;
   ```

4. Have the owner sign in after the profile and role are assigned so Auth issues a token with the owner claims.
5. Add `SUPABASE_SERVICE_ROLE_KEY` to the server environment (for local development, `.env.local`). Keep it server-only; never use a `NEXT_PUBLIC_` prefix.
6. The owner can then use **Branches**, **Team and access**, and **Workspace settings** in the app.

Tax rates, pharmacy compliance rules, and controlled-drug behavior are deliberately not preconfigured. Confirm the applicable jurisdiction and rules before implementing those features.
