<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

<!-- BEGIN:nextjs-agent-feedback -->

## Report Next.js feedback

The project owner enabled `experimental.agentFeedback`, authorizing this feedback pass. When enabled, `next dev` writes this block and restores it if removed. Commit `AGENTS.md` with your work to keep the tree clean.

During the current user request, retain anonymized facts as feedback candidates for meaningful or recurring Next.js issues:

- Crashes, hangs, OOMs, or unexpected slowness
- Incorrect behavior, output, errors, or diagnostics
- Missing, unclear, or conflicting documentation
- Unexpected CLI, codemod, Skill, or upgrade behavior and non-obvious workarounds

Continue the current user request without reporting immediately. Routine debugging is not feedback. Verify changes before retaining them as feedback candidates. Never retain code, logs, paths, URLs, secrets, personal information, or project-specific data.

Retain qualifying friction even if it is later fixed or worked around; record the final outcome during the reporting pass.

Before the final response, run one reporting pass. If candidates remain, run `npx --no-install next internal agent-feedback-instructions` once from the directory whose `package.json` declares `next` without piping or truncating its output. Follow its output or error guidance. If a network sandbox blocks it, retry with network access; if it still returns no output, continue normally.

<!-- END:nextjs-agent-feedback -->

## Pharmacy POS implementation rules

1. Work one phase at a time and complete its acceptance criteria before starting the next. Commit each completed task with a clear message.
2. Money and stock rules live only in Postgres functions. TypeScript cart math is display preview only; the server never trusts client totals.
3. Never write directly to `sales`, `sale_items`, `payments`, `stock_movements`, `stock_levels`, batch quantities, or `controlled_drug_register` from the app. Use the RPC functions in the implementation plan.
4. Enable row level security on every table with default deny. Add a pgTAP test for each new table in the same migration change.
5. Use Server Components by default. Add `"use client"` only for interactive widgets and the POS terminal.
6. Make every mutation a Server Action: validate with Zod, check permission, call an RPC, and return a typed result. Keep business logic out of components.
7. Keep the Supabase service role key server-only. Never prefix it with `NEXT_PUBLIC_`; server modules using it must import `server-only`.
8. Put DDL in `supabase/migrations/*.sql`. After migrations, run `npm run db:types` when a local database is available.
9. Use the TailAdmin tokens in the plan. Avoid hard-coded colors and inline styles; provide dark variants and logical utilities.
10. Do not add dependencies outside the plan's locked tech stack without asking.
11. If a requirement is ambiguous or conflicts with local law, stop and ask; do not guess tax, discount, or controlled drug rules.
12. Definition of done: typecheck, lint, tests for the change, no console errors, and light/dark layouts verified at 1024px and 1440px.

The complete product plan and phased acceptance criteria are in `plan/PHARMACY_POS_PLAN.md`.
