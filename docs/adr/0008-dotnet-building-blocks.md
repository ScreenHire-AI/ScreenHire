---
type: Decision
title: "ADR-0008: .NET building blocks under a permissive-licence policy"
description: "The .NET library for each concern (Wolverine, ASP.NET Core Identity, Aspire, OpenAPI with Scalar, Orval, named query filters with RLS, Mapperly) under the permissive-licence policy, and the packages it bans, such as MediatR, AutoMapper and Finbuckle."
tags: [adr, dotnet, licences]
---
# ADR-0008: .NET building blocks under a permissive-licence policy

- **Status:** Accepted (2026-10-18) — technical defaults, revisitable per component
- **Research:** `docs/research/dotnet-building-blocks.md`

## Decision

| Concern | Choice | Notes |
|---|---|---|
| Messaging, durable jobs, outbox, scheduling, in-process mediator | **Wolverine** (MIT) + Postgres/EF Core | Outbox in the same transaction as `SaveChanges`; cron recurring messages for board sync. Fallback: TickerQ + hand-written outbox |
| Auth (now) | **ASP.NET Core Identity, cookie auth**, passkeys via `SignInManager` (own endpoints) | SPA + API under one apex (`app.` / `api.`). OpenIddict when standard OIDC tokens are needed |
| Auth (enterprise) | **WorkOS** SSO + Directory Sync (SCIM), per-connection pricing | Users stay in our DB |
| Local orchestration | **Aspire 17** (MIT): Postgres, Valkey, Azurite, Astro + Vite apps | Remove/secure dashboard in any generated Compose output |
| API contract | Built-in **.NET 10 OpenAPI 3.1** + **Scalar** | `JsonNumberHandling.Strict`; avoid polymorphic DTOs |
| TS client | **Orval** (MIT) → Zod schemas + svelte-query client | Generated in CI |
| Multi-tenancy | **EF Core 10 named query filters + Postgres RLS backstop** | No Finbuckle (fee from 2026-11-10). Explicit audited cross-tenant path for the Signal Network |
| Validation / mapping / results | FluentValidation, **Mapperly**, ErrorOr | No AutoMapper (commercial + unpatched CVE) |
| HTTP resilience | Microsoft.Extensions.Http.Resilience | Not Polly directly (fee on next major) |
| Resume parsing | PdfPig + DocumentFormat.OpenXml; `.doc`/`.rtf` via LibreOffice headless or NPOI 2.7.6 pinned | No iText, no MuPDF.NET |
| Near-duplicates | pgvector + Pgvector.EntityFrameworkCore | HNSW in migrations |
| Images | SkiaSharp or NetVips | Not ImageSharp (build-time key enforcement) |
| Observability | OpenTelemetry → Grafana Cloud Free | Aspire dashboard in dev |
| Tests | xUnit v3, AwesomeAssertions, Aspire.Hosting.Testing, **Microsoft.Playwright** (MIT) for end-to-end, Deque.AxeCore.Playwright for accessibility; Testcontainers, Respawn, Bogus when needed | No FluentAssertions 8, no Verify 33+. Tests isolate data per organization rather than resetting (docs/process/testing.md) |

## Notes from implementation

- **Sign-in (2026-10-20).** Identity with cookie auth landed as decided, with OpenID Connect handlers for Google,
  Microsoft and generic providers, and emailed links in a hashed, single-use token table (Identity's token providers
  are stateless). Locally, navikt/mock-oauth2-server (MIT) is "Dev SSO" and Mailpit (MIT, through
  CommunityToolkit.Aspire.Hosting.MailPit) catches email; MailKit (MIT) is the SMTP adapter. Soluto's
  oidc-server-mock was rejected: it now builds on Duende IdentityServer. Details:
  `docs/architecture/sign-in-and-tenancy.md`.
- **Passkeys (2026-11-09).** `SignInManager`'s passkey support did the job, so no package was added. Only the Blazor
  template wires it, so the endpoints, the migration and the dashboard calls are ours (`/v1/auth/passkeys`, a
  `user_passkeys` table with a `last_used_at` column of ours, the browser's own WebAuthn). Three things were not obvious.
  `IdentityUserContext` reads the Identity schema version from the API's service provider, which the migrator, `dotnet ef`
  and the tests do not have, so `Stores.SchemaVersion = Version3` would give the API a different model from the
  migrations; the context maps the passkey table itself and the version stays 1. The store type is named in full so it
  uses our passkey row (the shortcut picks Identity's plain one). Identity throws when an answer arrives with no
  ceremony underway, which the endpoints turn into the ordinary refusal. The relying party and origin come from
  `ScreenHire:Domains`, with an exact origin match. Threat notes: `docs/architecture/sign-in-and-tenancy.md`. Tests use a
  software authenticator in the integration tests and Chromium's virtual authenticator (DevTools `WebAuthn`) in the
  end-to-end test, which runs headless (it needs no operating system prompt, and `localhost` is a secure context), so no
  headed-only switch was needed.
- **Multi-tenancy (2026-10-20).** The named query filter is `Tenant`, on every `ITenantOwned` entity. RLS settings
  are set per command by an EF command interceptor rather than once per transaction, because EF runs plain queries
  without a transaction; SaveChanges always runs in one so the setting can go first as its own command.
- **Workflow engine and transactional email (2026-10-20).** Email templates use Fluid.Core (MIT, Liquid syntax; its
  dependencies are Parlot, BSD-3-Clause, and Microsoft.Extensions.FileProviders.Abstractions, MIT). Scriban (BSD-2-Clause) would also pass the policy; Fluid was
  chosen for explicit HTML encoding per render, which keeps candidate names out of the markup. The CallWebhook action
  uses one long-lived `HttpClient`, not `IHttpClientFactory`: the service defaults add a retrying resilience handler to
  every factory client, Wolverine already retries the action, and the opt-out (`RemoveAllResilienceHandlers`) is still
  experimental. Details: `docs/architecture/workflow-engine.md` section 8.

## Licence policy
- Prefer MIT / Apache-2.0 / BSD / PostgreSQL licences.
- **CI licence check** (NuGet + npm) fails on unapproved licences; every major-version bump is a licence review.
- Libraries with revenue thresholds (MediatR, MassTransit, Duende, QuestPDF, ImageSharp) are not used unless this ADR is
  amended with the threshold and an exit plan.

## Exceptions

Packages outside the preferred licences, each limited to the scope stated. Anything else needs its own entry here.

| Package | Licence | Scope | Why it is acceptable |
|---|---|---|---|
| `Deque.AxeCore.Commons` (axe-core), via `Deque.AxeCore.Playwright` (MIT) | MPL-2.0 | Test-only: `tests/ScreenHire.E2E` | The whole package is MPL-2.0 (Deque's .NET code and the bundled axe-core). Its copyleft is file-level: it applies only to modified versions of those files, which we neither modify nor ship; it never reaches a production artefact. Added 2026-10-20 with the test harness. |
| `axe-core` (npm), via `lighthouse` (Apache-2.0) | MPL-2.0 | Dev-only: `apps/marketing/scripts/lighthouse.mjs` (`pnpm verify:lighthouse`), installed from `tools/lighthouse/` on first use, outside the workspace install | Lighthouse bundles axe-core for its accessibility audits. The copyleft is file-level and covers only modified versions of those files, which we neither modify nor ship; `lighthouse` is a dependency of `tools/lighthouse`, not of any workspace package, and never reaches the built site. Added 2026-10-20 with the marketing budgets; moved out of `apps/marketing` on 2026-11-01 so a new worktree's install skips its 73 packages. |
| `@iconify-json/lucide` (npm) | ISC | Dev-only: `apps/dashboard`, compiled into the build by `unplugin-icons` (MIT) as Svelte components | ISC is the MIT licence in shorter words, the same grant and the same notice duty. It replaces `@lucide/svelte` (also ISC): the same icons, but one JSON file where `@lucide/svelte` has three files per icon, 8,100 of the 44,000 files a worktree's install linked. Added 2026-11-01. |
| `semver` (npm) | ISC | Dev-only: a root `devDependency` for `scripts/upgrade-deps.mjs` | The same ISC grant as the row above, with no dependencies of its own. It is npm's own range library, so `/upgrade-deps` checks peer ranges exactly as pnpm will rather than with a rewrite. It was already in the tree through other packages, but pnpm does not let a root script import a package it does not declare. Added 2026-11-18. |
| `axe-core` (npm), directly | MPL-2.0 | Test-only: `apps/dashboard` Vitest (`src/test-support/axe.ts`) | The dashboard's component tests run axe in jsdom. The same file-level copyleft as the rows above: we neither modify nor ship its files, and it is a devDependency that never reaches the built dashboard. Added 2026-10-21 with the design system components. |
| `@fontsource-variable/*` (npm): Bricolage Grotesque, Hanken Grotesk, JetBrains Mono and the heading fonts of ADR-0018 | OFL-1.1 | Production: `packages/ui`, self-hosted by every frontend | The SIL Open Font License lets us bundle, embed and serve the fonts with our pages. We serve the font files as the packages ship them, and we never sell them on their own or modify them. Added 2026-10-30 with branding (ADR-0018); the row also covers the three fonts the design system already used. Since ADR-0031 the API also downloads other Google Fonts families under the OFL or Apache 2.0 from Fontsource and serves their WOFF2 files unmodified, each with its licence text stored and served beside it; any other licence is refused. |
| `@img/sharp-*` (npm), the libvips binaries of `sharp` (Apache-2.0), via `astro` | Apache-2.0 AND LGPL-3.0-or-later | Build-time: Astro's image optimisation when `apps/marketing` builds | sharp loads libvips as a separate, unmodified shared library, which the LGPL allows without placing our code under it. It runs on the build machine only: the marketing site ships the images it produced, never the library, and the careers server imports no Astro image code. Recorded 2026-12-02 by the dependency upgrade; sharp was already a dependency. |
| `sentry` (npm), via `lighthouse` (Apache-2.0) | FSL-1.1-Apache-2.0 | Dev-only: `tools/lighthouse`, outside the workspace install | The Functional Source License allows every use except offering a product that competes with Sentry, and each release becomes Apache-2.0 two years after it ships. We only run it inside Lighthouse on a developer's machine or CI, and it never reaches a built app. Recorded 2026-12-02 by the dependency upgrade; it was already a dependency. |
