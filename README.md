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

## Quality checks

```bash
npm run typecheck
npm run lint
npm run test
npm run e2e
npm run format:check
```

Database pgTAP tests run against a local/test database. Do not run the local seed or concurrency fixture on the live pharmacy project.
