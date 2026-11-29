# Early 2027 Enhancements Plan

This document is the umbrella delivery plan and triage ledger for all 30 open issues in `pafenorthwest/Festival` targeting late 2026 through Early 2027. It sequences admin readiness, membership/operations hardening, the four-state class registration lifecycle, multi-household ensembles, participant registration tables, and the one-off 2027 scheduling handoff around Festival's real calendar checkpoints.

## Overview and Relationship to PR #482

Two complementary documents govern Early 2027 work so there are no competing roadmaps on `main`:

- **Authoritative class-registration lifecycle specification ([PR #482](https://github.com/pafenorthwest/Festival/pull/482), `specs/class-registration-lifecycle.md`)**: Defines the four-state registration contract (`Waitlist`, `Available for registration`, `Registered`, `Withdrawn`) and the 5-phase build sequence covering 17 registration, checkout, reporting, scheduling, and performance issues (`#479`, `#246`, `#481`, `#458`, `#410`, `#357`, `#480`, `#340`, `#328`, `#483`, `#484`, `#478`, `#477`, `#485`, `#30`, `#451`, `#247`).
- **Umbrella Early 2027 delivery and triage ledger (this document)**: Covers all 30 open issues—embedding PR #482's 5 lifecycle phases by reference into concrete 2027 release checkpoints while placing the remaining 13 open admin, membership, operations, deferred, and tracking issues (`#341`, `#333`, `#476`, `#453`, `#454`, `#459`, `#95`, `#260`, `#38`, `#172`, `#133`, `#98`, `#216`) in explicit execution order.

### Key Calendar Checkpoints

| Checkpoint | Target Date | Scope Summary |
| :--- | :--- | :--- |
| **Track 0 & Membership Launch** | Dec 1, 2026 – Early Jan 2027 | Production monitoring/hardening, membership checkout recovery fixes, membership division messaging, admin Pacific timezone fix, and admin catalog/UI readiness |
| **Checkpoint 1: Jan 12 Class Registration Opening** | Jan 12, 2027 (12:00 PM PT) | Core 4-state registration & waitlist lifecycle, prerequisite enforcement & blocker UX, cross-household ensembles, verified same-cart recovery, read-only registrar payment lookup, and focused concurrency smoke check |
| **Checkpoint 2: Registration Reports** | Mid Jan – Feb 2027 | Refactored `My Registrations` tables with CSV export for parents, teachers, and accompanists (ships before schedule publication) |
| **Checkpoint 3: 2027 Schedule Publication** | Late Feb – Mar 2027 *(post-Feb 16 close)* | One-off eligible roster CSV export and dry-run/idempotent schedule assignment import populating class date/time and room in participant tables |
| **Post-Launch Hardening & Deferred Backlog** | Spring 2027+ | Full 500-user spike performance tuning, Shopify defense-in-depth, multi-line replacement-cart recovery, full schedule portal, and post-MVP membership features |

## Release Checkpoints and Dependency Flow

```mermaid
flowchart TD
    T0["Track 0: Immediate Admin, Membership & Ops Readiness<br/>#458, #341, #333, #476, #453, #454, #459, #95"]
    LP1["Checkpoint 1 / Lifecycle Phase 1: Domain Foundation<br/>#479 (BE), #246 (+ #483 BE hooks if pulled forward)"]
    LP2["Checkpoint 1 / Lifecycle Phase 2: Checkout & Payment<br/>#481 (BE), #410 (live verify), #357"]
    LP3["Checkpoint 1 / Lifecycle Phase 3: Parent, Admin & Registrar UX<br/>#479 (FE), #480, #481 (FE), #340, #328, #483, #484"]
    SMOKE["Pre-Jan 12 Gate: Focused #30 Concurrency Smoke Test"]
    CP2["Checkpoint 2: Registration Reports (Phase 4a)<br/>#478 (Parent), #477 (Teacher & Accompanist)"]
    CP3["Checkpoint 3: 2027 Schedule Publication (Phase 4b)<br/>#485 (Roster Export + Dry-Run/Idempotent Import)"]
    POST["Post-Launch Hardening & Deferred Backlog<br/>Phase 5 (#30 full, #451, #247) + Deferred (#260, #38, #172, #133, #98, #216)"]

    T0 --> LP2
    T0 --> LP3
    LP1 --> LP2 --> LP3 --> SMOKE
    LP1 --> CP2
    SMOKE --> CP2
    CP2 --> CP3
    CP3 --> POST
```

## Track 0: Immediate Admin, Membership, and Ops Readiness

These 8 issues are independent of the new four-state class registration machine and should ship ahead of January 12 (with membership, monitoring, and admin window fixes landing first around the December 1 membership rollout).

> **Note on `#458`:** PR #482 lists `#458` inside Lifecycle Phase 2 (step 8). Because the Pacific time serialization offset is an isolated admin form/API bug, it can be fixed and merged immediately in Track 0 so admins can configure the January 12 – February 16 registration window accurately well before registration opens.

| Order | Issue | Title & Focus | Labels | Milestone | Dependencies / Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | [#458](https://github.com/pafenorthwest/Festival/issues/458) | Festival admin registration window saves Pacific times eight hours early | `target: jan-12-launch`, `bug`, `backend`, `frontend` | `Jan 12 Registration Launch` | Unblocks accurate Jan 12 – Feb 16 window setup; also tracked in PR #482 Phase 2 step 8 |
| 2 | [#333](https://github.com/pafenorthwest/Festival/issues/333) | Front End: Fix overlapping festival dates and controls in organization admin | `target: jan-12-launch`, `bug`, `frontend`, `ux` | `Jan 12 Registration Launch` | Pairs cleanly with `#458` admin festival screen cleanup |
| 3 | [#476](https://github.com/pafenorthwest/Festival/issues/476) | Improve Membership Division Selection Instructions and Validation Messages | `target: jan-12-launch`, `enhancement`, `frontend`, `ux` | `Jan 12 Registration Launch` | Immediate UX polish for early membership checkout |
| 4 | [#453](https://github.com/pafenorthwest/Festival/issues/453) | Recover an attached membership cart after switching Shopify shops | `target: jan-12-launch`, `bug`, `backend`, `shopify` | `Jan 12 Registration Launch` | Land before `#454` so shop-switch recovery builds a valid shop-scoped cart |
| 5 | [#454](https://github.com/pafenorthwest/Festival/issues/454) | Recheck Shopify Storefront settings inside the recovery handoff transaction | `target: jan-12-launch`, `bug`, `backend`, `shopify` | `Jan 12 Registration Launch` | Follows `#453` to guard recovery handoff against concurrent Storefront setting changes |
| 6 | [#341](https://github.com/pafenorthwest/Festival/issues/341) | Front End / Back End: Warn admins when a class has no matching prerequisite class | `target: jan-12-launch`, `enhancement`, `backend`, `frontend`, `registration` | `Jan 12 Registration Launch` | Catch broken Concerto/Solo age-band prerequisites while configuring the 2027 catalog; complements `#340` |
| 7 | [#459](https://github.com/pafenorthwest/Festival/issues/459) | ops(monitoring): provision isolated `/opt/monitoring` Grafana Cloud Alloy + Postgres 17 telemetry stack post-v0.4.3 | `target: jan-12-launch`, `enhancement` | `Jan 12 Registration Launch` | Operational visibility ahead of membership traffic and Jan 12 registration spike |
| 8 | [#95](https://github.com/pafenorthwest/Festival/issues/95) | Back End: Security - Production edge, network, and operator hardening | `target: jan-12-launch`, `Security`, `backend` | `Jan 12 Registration Launch` | Operator network/edge controls paired with `#459` before high-traffic registration |

## Checkpoint 1: Jan 12 Class Registration Opening

Checkpoint 1 delivers the core four-state registration lifecycle (`Waitlist`, `Available for registration`, `Registered`, `Withdrawn`), cross-household ensemble registration, verified same-cart checkout recovery, and read-only registrar payment lookup before class registration opens on **January 12, 2027 at noon PT**. It follows the first three phases of PR #482 (`specs/class-registration-lifecycle.md`) plus a focused `#30` concurrency smoke check.

### Lifecycle Phase 1 — Registration Domain Foundation

Establish the unified backend state machine, persistence schema/migrations (reconciling `class_entitlements`, `festival_class_waitlist_entries`, and `registration_metadata`), state-aware capacity accounting, terminal `Withdrawn` transitions, and audit logging before building new UI.

| Order | Issue | Scope | Labels | Milestone | Dependencies / Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 9 | [#479](https://github.com/pafenorthwest/Festival/issues/479) *(Backend)* | Unified 4-state registration domain, full metadata capture on waitlist submission, transitions, withdrawal, and capacity rules | `target: jan-12-launch`, `enhancement`, `backend`, `frontend`, `registration` | `Jan 12 Registration Launch` | Anchors `#479`–`#481`; aligns with PR #482 Phase 1 (also note `#483` ensemble schema/hooks if pulled ahead into Phases 1–2) |
| 10 | [#246](https://github.com/pafenorthwest/Festival/issues/246) | Waitlist Entitlements coordination record (purchase permission model) | `target: jan-12-launch`, `enhancement`, `backend`, `registration` | `Jan 12 Registration Launch` | Coordinated into `#479`–`#481` per PR #482; close once `#479`–`#481` deliver the lifecycle |

### Lifecycle Phase 2 — Checkout and Payment Integration

Connect `Available for registration` purchase permissions, capacity/deadline overrides, prerequisite enforcement, verified Shopify `orders/paid` transitions, checkout-lock protection against unpaid withdrawal, and live cart restoration.

| Order | Issue | Scope | Labels | Milestone | Dependencies / Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 11 | [#481](https://github.com/pafenorthwest/Festival/issues/481) *(Backend)* | Purchase authorization for promoted `Available for registration` entries, prerequisite/override checks, checkout locks, and payment projection | `target: jan-12-launch`, `enhancement`, `backend`, `frontend`, `registration`, `shopify` | `Jan 12 Registration Launch` | Depends on `#479` backend domain; highest-risk Shopify boundary |
| 12 | [#410](https://github.com/pafenorthwest/Festival/issues/410) | Restore pending Shopify checkout after login using live cart and order verification | `target: jan-12-launch`, `bug`, `backend`, `frontend`, `shopify` | `Jan 12 Registration Launch` | Core restoration code landed in PR `#413`; remaining work is live Shopify verification plus promoted-entry and withdrawal-lock coverage |
| 13 | [#357](https://github.com/pafenorthwest/Festival/issues/357) | Track registration checkout review fixes and remaining recovery issues | `target: jan-12-launch`, `auth`, `backend`, `shopify` | `Jan 12 Registration Launch` | Close remaining launch-critical payment correctness items; multi-line replacement recovery (`#260`) is deferred past Jan 12 |

### Lifecycle Phase 3 — Parent, Administrator, and Registrar Experiences

Once Lifecycle Phases 1–2 stabilize, the user-facing registration, admin, ensemble, and registrar lookup workflows can progress largely in parallel:

| Order | Issue | Scope | Labels | Milestone | Dependencies / Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 14 | [#479](https://github.com/pafenorthwest/Festival/issues/479) *(Frontend)* | Unified `/register` flow for both immediate paid registration and waitlist submission | `target: jan-12-launch`, `enhancement`, `backend`, `frontend`, `registration` | `Jan 12 Registration Launch` | Builds on `#479` backend contracts; paired with `#340` and `#328` |
| 15 | [#480](https://github.com/pafenorthwest/Festival/issues/480) | Admin waitlist management, promotion (`Waitlist` ↔ `Available for registration`), and withdrawal | `target: jan-12-launch`, `enhancement`, `backend`, `frontend`, `registration` | `Jan 12 Registration Launch` | Depends on Lifecycle Phases 1–2; confirm admin withdrawal path for already-paid `Registered` rows |
| 16 | [#481](https://github.com/pafenorthwest/Festival/issues/481) *(Frontend)* | Parent completion of administrator-promoted `Available for registration` items | `target: jan-12-launch`, `enhancement`, `backend`, `frontend`, `registration`, `shopify` | `Jan 12 Registration Launch` | Depends on `#481` backend + `#480` promotion flow |
| 17 | [#340](https://github.com/pafenorthwest/Festival/issues/340) | Explain all registration selection and Add to Cart blockers | `target: jan-12-launch`, `enhancement`, `frontend`, `ux`, `registration` | `Jan 12 Registration Launch` | Surfaces prerequisite, age, capacity, and checkout-lock blockers clearly in `#479` |
| 18 | [#328](https://github.com/pafenorthwest/Festival/issues/328) | Keep catalog-linked repertoire title and composer consistent while preserving manual entry | `target: jan-12-launch`, `bug`, `backend`, `frontend`, `registration` | `Jan 12 Registration Launch` | Applies consistently across `#479` initial submission and state-aware edits |
| 19 | [#483](https://github.com/pafenorthwest/Festival/issues/483) | 2027 class registration: Create an ensemble and let other guardians join | `target: jan-12-launch`, `enhancement`, `backend`, `frontend`, `registration` | `Jan 12 Registration Launch` | Required before Jan 12; reuses `#479`–`#481` flows; incomplete rosters (`3 of 4`) stay on scheduling hold until complete or registrar-approved |
| 20 | [#484](https://github.com/pafenorthwest/Festival/issues/484) | 2027 class registration: Read-only registrar lookup for Shopify payment and registration status | `target: jan-12-launch`, `enhancement`, `backend`, `frontend`, `shopify` | `Jan 12 Registration Launch` | Required before Jan 12; reuses `#410`/`#357` reconciliation data without adding mutations or automatic refunds |

> **Pre-Jan 12 Concurrency Gate:** Before opening registration on Jan 12, run a focused concurrency smoke test from `#30` covering simultaneous waitlist submissions, promotions, withdrawals, checkout locks, and capacity cache invalidation (see [Post-Launch Hardening](#post-launch-hardening-and-deferred-backlog) for full `#30` tracking).

## Checkpoint 2: Registration Reports

Corresponding to PR #482 **Phase 4a**, these two companion issues refactor `My Registrations` into role-specific tables with CSV export. They ship as soon as the registration lifecycle is stable, without waiting for schedule publication.

| Order | Issue | Title & Focus | Labels | Milestone | Dependencies / Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 21 | [#478](https://github.com/pafenorthwest/Festival/issues/478) | Refactor `My Registrations` into Parent Student Registration Table with CSV Export | `target: reports-and-schedule`, `enhancement`, `backend`, `frontend`, `registration`, `scheduling` | `2027 Registration Reports & Schedule` | Shows all 4 states and permitted actions (`Complete Registration`, two-step `Withdraw`); time/room columns populate once `#485` publishes |
| 22 | [#477](https://github.com/pafenorthwest/Festival/issues/477) | `My Registrations` – Teacher and Accompanist Student Registration Tables with CSV Export | `target: reports-and-schedule`, `enhancement`, `backend`, `frontend`, `registration`, `scheduling` | `2027 Registration Reports & Schedule` | Shares query/table components with `#478`; time/room columns populate once `#485` publishes |

## Checkpoint 3: 2027 Schedule Publication

Corresponding to PR #482 **Phase 4b**, `#485` provides the minimal roster export and validated assignment import needed for the 2027 season after registration closes on **February 16, 2027**, without blocking on a full scheduling workspace or `#38`.

| Order | Issue | Title & Focus | Labels | Milestone | Dependencies / Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 23 | [#485](https://github.com/pafenorthwest/Festival/issues/485) | 2027 scheduling: Export the eligible roster and publish a one-off schedule | `target: reports-and-schedule`, `enhancement`, `backend`, `scheduling` | `2027 Registration Reports & Schedule` | Exports active confirmed registrations (one entry per complete ensemble; excludes waitlist/available/withdrawn) and runs a dry-run/idempotent assignment import feeding `#477`/`#478`. *(Note: [PR #469](https://github.com/pafenorthwest/Festival/pull/469) currently has `CHANGES_REQUESTED` recommending smaller room/day setup plus `#485`.)* |

## Post-Launch Hardening and Deferred Backlog

These 9 issues are tracked explicitly outside the January 12 launch gate and 2027 schedule publication critical path:

| Order | Issue | Title & Focus | Labels | Milestone | Disposition / Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 24 | [#30](https://github.com/pafenorthwest/Festival/issues/30) | Back End: Phase 4 Registration Spike Performance Hardening | `target: post-launch`, `help wanted`, `backend`, `performance` | `Post-Launch / Backlog` | PR #482 Phase 5: run a focused concurrency smoke check before Jan 12; full 500-user spike suite and tuning follow post-launch |
| 25 | [#451](https://github.com/pafenorthwest/Festival/issues/451) | perf: v0.4.2 performance follow-ups (registration lookup caching, waitlist lock trimming, P95 CI gates) | `target: post-launch`, `enhancement`, `backend`, `performance` | `Post-Launch / Backlog` | PR #482 Phase 5 performance follow-up |
| 26 | [#247](https://github.com/pafenorthwest/Festival/issues/247) | Back End (Deferred): Shopify Defense in Depth | `target: post-launch`, `low priority`, `backend`, `shopify` | `Post-Launch / Backlog` | PR #482 Phase 5 safeguard follow-up; not a Jan 12 launch gate |
| 27 | [#260](https://github.com/pafenorthwest/Festival/issues/260) | Front End / Back End: Phase 4 Multi-Line Item Recovery | `target: post-launch`, `low priority`, `enhancement`, `backend`, `frontend`, `shopify` | `Post-Launch / Backlog` | Explicitly deferred past Jan 12 in PR #482; `#410` covers safe same-cart recovery for launch |
| 28 | [#38](https://github.com/pafenorthwest/Festival/issues/38) | Front End / Back End (Side Quest): Personalized Schedule Portal and Public Class Schedule | `target: post-launch`, `help wanted`, `low priority`, `scheduling` | `Post-Launch / Backlog` | Deferred past 2027 schedule publication; `#477`, `#478`, and `#485` cover 2027 delivery |
| 29 | [#172](https://github.com/pafenorthwest/Festival/issues/172) | Front End / Back End (Deferred): Teacher multi-division policy and checkout snapshots | `target: post-launch`, `low priority`, `enhancement`, `backend`, `frontend` | `Post-Launch / Backlog` | Deferred past Early 2027 critical path |
| 30 | [#133](https://github.com/pafenorthwest/Festival/issues/133) | Front End / Back End (Later Phase): Paid accompanist Shopify checkout and order projection | `target: post-launch`, `low priority`, `enhancement`, `backend`, `frontend`, `shopify` | `Post-Launch / Backlog` | Later phase; `$0` free accompanist path remains active for 2027 |
| 31 | [#98](https://github.com/pafenorthwest/Festival/issues/98) | Front End / Back End (Post-MVP): Membership cancellation and refund approval workflow | `target: post-launch`, `low priority`, `enhancement`, `backend`, `frontend`, `shopify` | `Post-Launch / Backlog` | Post-MVP; manual Shopify refunds + Festival withdrawal + `#484` cover 2027 |
| 32 | [#216](https://github.com/pafenorthwest/Festival/issues/216) | Front End / Back End (FYI): Repository files exceeding 500 lines for modularization review | `target: post-launch`, `low priority` | `Post-Launch / Backlog` | Ongoing maintainability awareness tracker; not on the Jan–Feb 2027 critical path |

*(Items 9 and 11 split `#479` and `#481` into Backend and Frontend sub-phases matching PR #482, for 30 unique open issues total.)*

## GitHub Labels and Milestones

To avoid colliding with `Phase 0`–`Phase 5` in `specs/ROADMAP-2026.md` and `Phase 1`–`Phase 5` in `specs/class-registration-lifecycle.md`, issue triage uses **three GitHub Milestones**, **three cutline labels**, and **five domain/layer labels** alongside the repository's existing labels (`bug`, `enhancement`, `frontend`, `ux`, `auth`, `Security`, `help wanted`, `low priority`):

### Milestones

| Milestone | Due Date | Purpose |
| :--- | :--- | :--- |
| `Jan 12 Registration Launch` | `2027-01-12` | Track 0 admin/ops readiness and Checkpoint 1 class registration launch issues |
| `2027 Registration Reports & Schedule` | `2027-02-28` | Checkpoint 2 registration tables/CSV exports (`#477`, `#478`) and Checkpoint 3 one-off scheduling handoff (`#485`) |
| `Post-Launch / Backlog` | — | Phase 5 post-launch hardening (`#30`, `#451`, `#247`) and deferred/tracking issues |

### Added Labels

| Label | Kind | Description |
| :--- | :--- | :--- |
| `target: jan-12-launch` | Cutline | Target for Jan 12, 2027 class registration opening |
| `target: reports-and-schedule` | Cutline | Target for 2027 registration reports and schedule publication |
| `target: post-launch` | Cutline | Post-launch follow-up, deferred, or backlog work |
| `backend` | Layer | Backend services, APIs, and database schema |
| `registration` | Domain | Class registration, waitlist, and lifecycle workflows |
| `shopify` | Domain | Shopify checkout, webhooks, recovery, and payment projection |
| `scheduling` | Domain | Festival scheduling, roster export, and schedule views |
| `performance` | Domain | Load testing, caching, and latency hardening |
