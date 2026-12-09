# 1stmed Pharmacy POS

An invite-only pharmacy workspace built with Next.js 16, Tailwind CSS v4, and Supabase.

## Local development

Install dependencies and configure the hosted Supabase project in `.env.local`:

```text
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=
NEXT_PUBLIC_SITE_URL=http://localhost:3000
SUPABASE_SERVICE_ROLE_KEY=
```

The service role key is server-only. Do not prefix it with `NEXT_PUBLIC_`.

```bash
npm install
npm run dev
```

The app has no public sign-up page. An initial owner must be bootstrapped through Supabase Dashboard, then that owner can invite staff from **Team and access**. See [Phase 1 hosted setup](supabase/PHASE1_HOSTED_SETUP.md).

## Database changes

All DDL belongs in `supabase/migrations`. This workspace currently uses a hosted Supabase project without Docker. Do not run `npm run db:reset` against the hosted project. The seed file is for local development only.

The Phase 0 schema was manually applied through the Supabase SQL Editor, which may leave the CLI migration history unrecorded. Reconcile that history before using `supabase db push`. The Phase 1 hosted migration and owner bootstrap steps are documented in `supabase/PHASE1_HOSTED_SETUP.md`.

For Phase 3, apply migrations in order through the development project's SQL Editor, then run the matching rollback tests in separate queries. An exception containing `PASS: … checks` is the expected test result. Record confirmed results in [the hosted migration log](supabase/APPLIED.md), then regenerate the database types from the development project's **Generate types** view into `src/types/database.types.ts`.

## Point of sale

- In **Registers**, select the branch and set the print mode and paper width. Use **Test print** to grant access to an ESC/POS printer and verify output. Serial printing uses 9600 baud and requires a browser with Web Serial support. The terminal uses browser print if the serial printer cannot be opened. Configure the roll width in the browser's printer dialog.
- Managers and owners can use **Set PIN** in the workspace header. Leave the current PIN blank on first setup. Staff need a manager or owner PIN for discounts above their cap and for reversals they cannot approve themselves.
- Open **POS**, choose an available register, and enter the opening cash. Record pay-ins, pay-outs, and drops as they happen. At shift close, count each denomination, submit the count, and print the Z-report. Blind cash count hides the expected total until the count is submitted.
- Review the receipt layout and Senior/PWD settings with an accountant before using them for real sales.

## POS development verification

Use a separate Supabase development project. Apply [the large catalog seed](supabase/seed/dev_seed_large.sql) in its SQL Editor, then assign two disposable cashier accounts and a test manager to the **POS load test** branch. Set the manager PIN under **Set PIN**. The seed adds 5,000 synthetic products and two dedicated test registers.

Set `POS_TEST_DEV_URL` to the development project's URL. It must match `NEXT_PUBLIC_SUPABASE_URL`. Set `POS_TEST_CASHIER_A_EMAIL`, `POS_TEST_CASHIER_A_PASSWORD`, `POS_TEST_CASHIER_B_EMAIL`, and `POS_TEST_CASHIER_B_PASSWORD` in the local environment. Run `npm run test:concurrency` to sell the seeded last unit and check five concurrent submissions of a second sale. Restore the last-unit test product to exactly one in-stock unit through development inventory before repeating the test.

To run the browser workflow, set `POS_E2E=1`, `POS_TEST_MANAGER_NAME`, and `POS_TEST_MANAGER_PIN` alongside the development URL and cashier A credentials. Run `npm run e2e -- tests/e2e/pos.spec.ts`. The checkout timing against hosted development data and physical printer output are pending verification.

## Quality checks

### Owner Overview

The Overview uses Manila dates and compares the selected period with the preceding period of the same length. Owners can select any branch or all branches. Managers see their own branch; gross margin and expiring inventory cost are owner-only. CSV exports are audit-logged.

In the Supabase **development** project's SQL Editor, apply [the overview migration](supabase/migrations/20261209002500_owner_overview.sql) and [the export audit migration](supabase/migrations/20261209002600_owner_overview_export.sql). Run the [overview test](supabase/tests/owner_overview.test.sql) and [export audit test](supabase/tests/owner_overview_export.test.sql) in separate runs. Each test reports its pass count with `P0001` to roll back the fixtures.

For the signed-in Playwright checks, set `OVERVIEW_E2E=1`, `OVERVIEW_TEST_DEV_URL` and `OVERVIEW_TEST_BRANCH_ID`. Set `OVERVIEW_TEST_OWNER_EMAIL` and `OVERVIEW_TEST_OWNER_PASSWORD`, and the corresponding `MANAGER` and `CASHIER` variables for development-only accounts. Run `npm run e2e -- tests/e2e/owner-overview.spec.ts`.

### Local checks

```bash
npm run typecheck
npm run lint
npm run test
npm run e2e
npm run format:check
```

Database pgTAP tests run against a local/test database. Do not run the local seed or concurrency fixture on the live pharmacy project.
