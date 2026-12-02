# AbanoubAI implementation handoff — 2026-12-02

## Repository and protected project boundaries
- Repository: `aabbanoup-a11y/reflex-nexus`
- Lovable project: `f343cb8e-77bb-41d3-b7e1-5d6f7dc4998f`
- Supabase project: `wobfdslqlmvlatyrtgkd`
- Active engineering branch: `agent/ci-typecheck-fix-20261202`
- Review PR: `https://github.com/aabbanoup-a11y/reflex-nexus/pull/41`
- Do not merge, publish, deploy, or apply database migrations without explicit owner approval.

## Work present on the engineering branch
- CI includes TypeScript checking, capability tests, companion policy tests, offline planner tests, scheduler tests, lint, web build, Android debug APK build, and Supabase Edge Function type checking.
- Supabase-generated TypeScript types were refreshed. Memory table types and an RLS-protected migration are included in the PR; the migration has not been applied to the live database.
- Profile upsert no longer writes a non-existent `avatar_url` field.
- Chrome extension text submission passes the submit flag into its injected script.
- Cron validation now supports lists, ranges and steps; next-run calculation uses IANA timezone rules and searches actual matching instants. Job updates are scoped by both job ID and owner ID.
- Scheduler unit tests cover parsing, timezone calculation, weekday selection and owner scoping.

## Known incomplete product requirements — Lovable must finish
1. Android must become a genuinely native application with native screens/navigation and shared authenticated backend APIs. The current `MainActivity` still launches the web dashboard in a WebView; this does not satisfy the standalone Android requirement. Preserve existing pairing, notification listener, accessibility service, voice and foreground-service behavior while migrating incrementally.
2. Scheduled jobs currently have CRUD and a browser-local tick only. There is no reliable server-side cron/worker that runs while the browser is closed, and ordinary instructions are not executed by the AI agent. Implement a server-side scheduler with durable claiming, idempotency, retry/backoff, run history, timezone correctness, per-user isolation, and a bounded agent execution contract. Do not mark a job successful merely because it was queued.
3. Telegram bot integration and webhook deployment are incomplete. Add secure pairing, webhook signature/secret validation, user-scoped conversations, delivery retries, and audit events. Keep bot tokens server-side.
4. Chrome extension needs a complete pairing UX, robust reconnect/refresh handling, permission minimization, clear approval for consequential actions, command expiration/idempotency, and end-to-end tests. Do not broaden to unrestricted browser control.
5. The capability registry must reflect only implemented and tested handlers. Do not count catalog entries, stubs, planned actions, or prompt descriptions as working capabilities. Each active capability needs a schema, authorization check, handler, audit event, timeout, error mapping and tests.
6. Shared identity, conversation history, memory, task state and audit trail must be consistent across web, Android, Chrome and Telegram. Define and test a single canonical API/data contract.
7. Review Supabase RLS and SECURITY DEFINER warnings before any production migration. Verify the actual schema and generated types; never weaken RLS to silence TypeScript.
8. Add end-to-end smoke tests and document actual installation, pairing, backup, recovery and update procedures.

## Acceptance requirements
- Preserve the current black-and-gold visual language and all existing web routes.
- Native Android screens must not be WebView wrappers or external website launches.
- No production data/schema mutation, deployment, release, PR merge or destructive action without explicit approval.
- Build and test each client against the same backend contract.
- Report each requirement as `implemented`, `tested`, `blocked`, or `not started`, with evidence. Never label planned/cataloged functionality as implemented.
- Do not request secrets in chat. Use Lovable's secure connector/secret manager and verify server-side environment configuration.
