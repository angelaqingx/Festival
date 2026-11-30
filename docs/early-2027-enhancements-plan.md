# Early 2027 Enhancements Plan

This document is the umbrella delivery plan and triage ledger for all **26 currently open issues** in `pafenorthwest/Festival` targeting late 2026 through Early 2027. It supersedes the initial 30-issue breakdown after PR #499 closed `#476`, PR #482 / PR #497 consolidated the class registration and ensemble backlogs into `#490`–`#496` (plus `#498` for standalone recovery reaper packaging), and `#505`–`#506` were filed for pre-Jan 12 registration bugs.

## Overview and Relationship to PR #482, PR #497, and PR #503

The Early 2027 roadmap is anchored by three active specifications/PRs alongside this umbrella ledger and the [Festival Board (Jan 12 Registration Launch)](https://github.com/orgs/pafenorthwest/projects/1/views/2?sliceBy%5Bvalue%5D=Jan+12+Registration+Launch):

- **Class registration lifecycle specification ([PR #482](https://github.com/pafenorthwest/Festival/pull/482), `specs/class-registration-lifecycle.md` + `specs/class-registration/phase-1..5-*.md`)**: Defines the four-state registration contract (`Waitlist`, `Available for registration`, `Registered`, `Withdrawn`), state diagram, withdrawal rules, and the five-phase implementation sequence tracked in `#490`, `#491`, `#492`, `#495`, and `#496` (with narrow Phase 2 follow-ups `#410`, `#357`, and `#458`).
- **Ensemble registration specification ([PR #497](https://github.com/pafenorthwest/Festival/pull/497), `specs/ensemble-registration.md`)**: Extracts multi-performer ensembles into a dedicated Jan 12 specification (single owning parent and single payment, immediately usable six-digit join code, oldest-performer Jan 1 age-bracket recalculation, and provisional class correction before checkout), tracked in `#494` and `#493` (superseding `#483`).
- **Abandoned class cart recovery ([PR #503](https://github.com/pafenorthwest/Festival/pull/503))**: Adds audited admin clearing of abandoned class checkout carts in the Checkout Recovery panel (operational companion advancing Phase 2 `#357` / `#410` / `#491` without closing `#357` or `#410`).
- **Umbrella Early 2027 delivery and triage ledger (this document)**: Maps all 26 open issues—embedding PR #482 and PR #497 into concrete 2027 calendar checkpoints while tracking the remaining admin, membership, pre-launch bug (`#505`, `#506`), operations, deferred, and follow-up issues (`#341`, `#333`, `#453`, `#454`, `#459`, `#95`, `#498`, `#247`, `#260`, `#38`, `#172`, `#133`, `#98`, `#216`).

### Key Calendar Checkpoints

| Checkpoint | Target Date | Scope Summary |
| :--- | :--- | :--- |
| **Track 0 & Membership Launch** | Dec 1, 2026 – Early Jan 2027 | Production monitoring/hardening, membership checkout recovery fixes, admin Pacific timezone fix, and admin catalog/UI readiness (`#476` completed in PR `#499`) |
| **Checkpoint 1: Jan 12 Class Registration Opening** | Jan 12, 2027 (12:00 PM PT) | Core 4-state registration & waitlist lifecycle (`#490`–`#492`), narrow checkout/window follow-ups (`#410`, `#357`, `#458`, PR `#503`), separate Ensemble track (`#494`, `#493`), and focused Phase 5 concurrency tests + one 500-user burst (`#496`) |
| **Checkpoint 2: Registration Reports** | Mid Jan – Feb 2027 | Refactored `My Registrations` parent, teacher, and accompanist tables with CSV export (`#495` Phase 4a — ships before schedule publication) |
| **Checkpoint 3: 2027 Schedule Publication** | Late Feb – Mar 2027 *(post-Feb 16 close)* | One-off eligible roster CSV export and dry-run/idempotent schedule import populating time and room fields in participant tables (`#495` Phase 4b) |
| **Post-Launch Hardening & Deferred Backlog** | Spring 2027+ | Full 500-user journey, 1,000-request mixed burst, measured tuning (`#496`), standalone reaper packaging (`#498`), Shopify defense-in-depth (`#247`), replacement-cart recovery (`#260`), full schedule portal (`#38`), and deferred membership items |

## Release Checkpoints and Dependency Flow

```mermaid
flowchart TD
    T0["Track 0: Immediate Admin, Membership & Ops Readiness<br/>#458, #333, #453, #454, #341, #459, #95 (#476 DONE in PR #499)"]
    LP1["Checkpoint 1 / Lifecycle Phase 1: Registration Data Foundation<br/>#490 (replaces #479 BE, #246)"]
    ENS1["Checkpoint 1 / Ensemble Phase 1: Schema & Data<br/>#494 (PR #497)"]
    LP2["Checkpoint 1 / Lifecycle Phase 2: Checkout & Payment<br/>#491, #410, #357 (+ PR #503 abandoned cart clear)"]
    LP3["Checkpoint 1 / Lifecycle Phase 3: Parent, Admin & Registrar UX<br/>#492 (replaces #479 FE, #480, #481 FE, #340, #328, #484)"]
    ENS2["Checkpoint 1 / Ensemble Phase 2: Backend API & UX<br/>#493 (PR #497)"]
    SMOKE["Pre-Jan 12 Gate: Focused #496 Lifecycle Tests + One 500-User Burst"]
    CP2["Checkpoint 2 & 3: Reports & 2027 Schedule Publication (Phase 4)<br/>#495 (Phase 4a reports/CSV -> Phase 4b roster export & schedule import)"]
    POST["Post-Launch Hardening & Deferred Backlog<br/>#496 (full tuning), #498, #247, #260, #38, #172, #133, #98, #216"]

    T0 --> LP2
    T0 --> LP3
    LP1 --> LP2 --> LP3 --> SMOKE
    LP1 --> ENS1 --> ENS2 --> SMOKE
    LP2 --> ENS2
    SMOKE --> CP2 --> POST
```

## Track 0: Immediate Admin, Membership, and Ops Readiness

These 7 open issues are independent of the new four-state class registration machine and should ship ahead of January 12 (with membership, monitoring, and admin window fixes landing first around the December 1 rollout). `#476` (*Improve Membership Division Selection Instructions and Validation Messages*) was completed and closed by [PR #499](https://github.com/pafenorthwest/Festival/pull/499).

> **Note on `#458`:** PR #482 references `#458` alongside Phase 2. Because the Pacific time serialization/reload offset is an isolated admin form/API bug, it can ship immediately in Track 0 so admins can configure the January 12 – February 16 registration window accurately well before registration opens.

| Order | Issue | Title & Focus | Labels | Milestone | Dependencies / Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 1 | [#458](https://github.com/pafenorthwest/Festival/issues/458) | Class registration phase 2: Fix Pacific registration window save and reload | `target: jan-12-launch`, `bug`, `backend`, `frontend` | `Jan 12 Registration Launch` | Unblocks accurate Jan 12 – Feb 16 window setup; also verified at Phase 2 boundary |
| 2 | [#333](https://github.com/pafenorthwest/Festival/issues/333) | Front End: Fix overlapping festival dates and controls in organization admin | `target: jan-12-launch`, `bug`, `frontend`, `ux` | `Jan 12 Registration Launch` | Pairs cleanly with `#458` admin festival screen cleanup |
| 3 | [#453](https://github.com/pafenorthwest/Festival/issues/453) | Recover an attached membership cart after switching Shopify shops | `target: jan-12-launch`, `bug`, `backend`, `shopify` | `Jan 12 Registration Launch` | Land before `#454` so shop-switch recovery builds a valid shop-scoped cart |
| 4 | [#454](https://github.com/pafenorthwest/Festival/issues/454) | Recheck Shopify Storefront settings inside the recovery handoff transaction | `target: jan-12-launch`, `bug`, `backend`, `shopify` | `Jan 12 Registration Launch` | Follows `#453` to guard recovery handoff against concurrent Storefront setting changes |
| 5 | [#341](https://github.com/pafenorthwest/Festival/issues/341) | Front End / Back End: Warn admins when a class has no matching prerequisite class | `target: jan-12-launch`, `enhancement`, `backend`, `frontend`, `registration` | `Jan 12 Registration Launch` | Pre-opening catalog check is recommended before Jan 12 catalog setup; any broader deferred admin warning UI stays separate per PR #482 |
| 6 | [#459](https://github.com/pafenorthwest/Festival/issues/459) | ops(monitoring): provision isolated `/opt/monitoring` Grafana Cloud Alloy + Postgres 17 telemetry stack post-v0.4.3 | `target: jan-12-launch`, `enhancement` | `Jan 12 Registration Launch` | Operational visibility ahead of membership traffic and Jan 12 registration spike |
| 7 | [#95](https://github.com/pafenorthwest/Festival/issues/95) | Back End: Security - Production edge, network, and operator hardening | `target: jan-12-launch`, `Security`, `backend` | `Jan 12 Registration Launch` | Operator network/edge controls paired with `#459` before high-traffic registration |

## Checkpoint 1: Jan 12 Class Registration Opening

Checkpoint 1 delivers the core four-state registration lifecycle (`#490`–`#492`), narrow checkout recovery/integrity fixes (`#410`, `#357`, plus PR `#503`), high-priority pre-payment and checkout contact bugs (`#505`, `#506`), and cross-household Ensemble registration (`#494`, `#493`) before class registration opens on **January 12, 2027 at noon PT**.

### Class Registration Lifecycle (PR #482 Phases 1–3 + Narrow Follow-Ups & Launch Bugs)

| Order | Issue | Scope | Labels | Milestone | Dependencies / Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 8 | [#490](https://github.com/pafenorthwest/Festival/issues/490) | Class registration phase 1: Registration data foundation | `target: jan-12-launch`, `backend`, `registration` | `Jan 12 Registration Launch` | Governed by `specs/class-registration/phase-1-registration-data.md` (consolidates `#479` BE and `#246`) |
| 9 | [#491](https://github.com/pafenorthwest/Festival/issues/491) | Class registration phase 2: Checkout and payment integration | `target: jan-12-launch`, `backend`, `registration`, `shopify` | `Jan 12 Registration Launch` | Governed by `specs/class-registration/phase-2-checkout-and-payment.md`; depends on `#490` |
| 10 | [#410](https://github.com/pafenorthwest/Festival/issues/410) | Class registration phase 2: Verify existing same-cart checkout recovery | `target: jan-12-launch`, `bug`, `backend`, `frontend`, `shopify` | `Jan 12 Registration Launch` | PR `#413` landed core restoration; verify promoted `available_for_registration` entries, live payment confirmation, and withdrawal locks |
| 11 | [#357](https://github.com/pafenorthwest/Festival/issues/357) | Class registration phase 2: Prevent stranded carts and duplicate checkout | `target: jan-12-launch`, `auth`, `backend`, `shopify` | `Jan 12 Registration Launch` | Launch-relevant stranded/duplicate checkout fixes (partially advanced by [PR #503](https://github.com/pafenorthwest/Festival/pull/503)); `#260` owns deferred replacement-cart recovery |
| 12 | [#506](https://github.com/pafenorthwest/Festival/issues/506) | Shopify checkout contact information missing after class registration payment | `bug`, `target: jan-12-launch`, `registration`, `shopify`, `high priority` | `Jan 12 Registration Launch` | High-priority bug on `int.artsfestival.online`: contact details supplied at Shopify checkout must persist and remain visible after refresh |
| 13 | [#492](https://github.com/pafenorthwest/Festival/issues/492) | Class registration phase 3: Parent, administrator and registrar experiences | `target: jan-12-launch`, `backend`, `frontend`, `registration` | `Jan 12 Registration Launch` | Governed by `specs/class-registration/phase-3-parent-and-admin.md` (consolidates `#479` FE, `#480`, `#481` FE, `#340`, `#328`, `#484`) |
| 14 | [#505](https://github.com/pafenorthwest/Festival/issues/505) | Preserve unsaved class registration fields before payment | `bug`, `ux`, `frontend`, `target: jan-12-launch`, `registration`, `high priority` | `Jan 12 Registration Launch` | High-priority session-draft persistence fix for unsaved musical piece and registration fields across tab switches/navigation (cleared on explicit Clear or full browser restart) |

### Ensemble Registration Track (PR #497)

| Order | Issue | Scope | Labels | Milestone | Dependencies / Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 15 | [#494](https://github.com/pafenorthwest/Festival/issues/494) | Ensemble phase 1: Schema and data representation | `target: jan-12-launch`, `backend`, `registration` | `Jan 12 Registration Launch` | Governed by `specs/ensemble-registration.md` (supersedes `#483`); depends on `#490` registration data contracts |
| 16 | [#493](https://github.com/pafenorthwest/Festival/issues/493) | Ensemble phase 2: Backend API, frontend and user experience | `target: jan-12-launch`, `backend`, `frontend`, `registration` | `Jan 12 Registration Launch` | Builds on `#494` and shared PR `#482` payment/checkout contracts (single owning parent, 6-digit join code, oldest-performer Jan 1 age bracket) |

> **Pre-Jan 12 Concurrency Gate (`#496`):** Before opening registration on Jan 12, run the focused Phase 5 lifecycle concurrency tests and one 500-user burst from `#496` (full 500-user journey, 1,000-request mixed burst, and measured tuning follow post-launch).

## Checkpoint 2: Registration Reports

Corresponding to PR #482 **Phase 4a** (`specs/class-registration/phase-4-reports-and-scheduling.md`), `#495` consolidates `#478` (Parent table + CSV) and `#477` (Teacher & Accompanist tables + CSV). The `My Registrations` tables and CSV exports ship with time and room columns once the registration lifecycle stabilizes, without waiting for schedule publication.

## Checkpoint 3: 2027 Schedule Publication

Corresponding to PR #482 **Phase 4b**, `#495` also owns the post-February 16 one-off scheduling handoff (consolidating `#485`): exporting the eligible confirmed roster, running a dry-run/idempotent schedule assignment import, and publishing explicit versioned class times and rooms into the participant tables—without blocking on `#38` or a full scheduling workspace.

| Order | Issue | Title & Focus | Labels | Milestone | Dependencies / Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 17 | [#495](https://github.com/pafenorthwest/Festival/issues/495) | Class registration phase 4: Registration reports and schedule publication | `target: reports-and-schedule`, `backend`, `frontend`, `scheduling` | `Registration Reports & Schedule` | Governed by `specs/class-registration/phase-4-reports-and-scheduling.md` (consolidates `#477`, `#478`, `#485`); reports/CSV ship first, followed by roster export and validated schedule import after Feb 16 |

## Post-Launch Hardening and Deferred Backlog

These 9 open issues sit outside the January 12 launch and 2027 schedule publication critical paths (with `#496` carrying a pre-Jan 12 smoke/burst gate while full tuning and defense-in-depth follow post-launch):

| Order | Issue | Title & Focus | Labels | Milestone | Disposition / Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 18 | [#496](https://github.com/pafenorthwest/Festival/issues/496) | Class registration phase 5: Performance and defense in depth | `target: jan-12-launch`, `target: post-launch`, `backend`, `performance` | `Post-Launch / Backlog` | Governed by `specs/class-registration/phase-5-performance.md` (consolidates `#30`, `#451`); focused lifecycle tests + one 500-user burst gate Jan 12, full 500-user journey + 1,000-request burst + tuning post-launch |
| 19 | [#498](https://github.com/pafenorthwest/Festival/issues/498) | Class checkout follow-up: Package the standalone recovery reaper | `target: post-launch`, `backend` | `Post-Launch / Backlog` | Follow-up packaging task for standalone recovery reaper |
| 20 | [#247](https://github.com/pafenorthwest/Festival/issues/247) | Back End (Deferred): Shopify Defense in Depth | `target: post-launch`, `low priority`, `backend`, `shopify` | `Post-Launch / Backlog` | Independently deferred follow-up safeguard; not a Jan 12 launch gate |
| 21 | [#260](https://github.com/pafenorthwest/Festival/issues/260) | Class checkout follow-up: Recover an unpaid multi-line purchase in one replacement cart | `target: post-launch`, `low priority`, `enhancement`, `backend`, `frontend`, `shopify` | `Post-Launch / Backlog` | Deferred past Jan 12; `#410` covers safe same-cart recovery for launch |
| 22 | [#38](https://github.com/pafenorthwest/Festival/issues/38) | Scheduling follow-up: Personalized and public schedule portal | `target: post-launch`, `help wanted`, `low priority`, `scheduling` | `Post-Launch / Backlog` | Deferred past 2027 schedule publication (`#495` covers 2027 delivery) |
| 23 | [#172](https://github.com/pafenorthwest/Festival/issues/172) | Front End / Back End (Deferred): Teacher multi-division policy and checkout snapshots | `target: post-launch`, `low priority`, `enhancement`, `backend`, `frontend` | `Post-Launch / Backlog` | Deferred past Early 2027 critical path |
| 24 | [#133](https://github.com/pafenorthwest/Festival/issues/133) | Front End / Back End (Later Phase): Paid accompanist Shopify checkout and order projection | `target: post-launch`, `low priority`, `enhancement`, `backend`, `frontend`, `shopify` | `Post-Launch / Backlog` | Later phase; `$0` free accompanist path remains active for 2027 |
| 25 | [#98](https://github.com/pafenorthwest/Festival/issues/98) | Front End / Back End (Post-MVP): Membership cancellation and refund approval workflow | `target: post-launch`, `low priority`, `enhancement`, `backend`, `frontend`, `shopify` | `Post-Launch / Backlog` | Post-MVP; manual Shopify refunds + Festival withdrawal cover 2027 |
| 26 | [#216](https://github.com/pafenorthwest/Festival/issues/216) | Front End / Back End (FYI): Repository files exceeding 500 lines for modularization review | `target: post-launch`, `low priority` | `Post-Launch / Backlog` | Ongoing maintainability awareness tracker; not on the Jan–Feb 2027 critical path |

## GitHub Labels and Milestones

To avoid colliding with `Phase 0`–`Phase 5` in `specs/ROADMAP-2026.md` and `Phase 1`–`Phase 5` in `specs/class-registration-lifecycle.md`, issue triage uses **three GitHub Milestones**, **three cutline labels**, and **five domain/layer labels** alongside the repository's existing labels (`bug`, `enhancement`, `frontend`, `ux`, `auth`, `Security`, `help wanted`, `low priority`):

### Milestones

| Milestone | Due Date | Purpose |
| :--- | :--- | :--- |
| `Jan 12 Registration Launch` | `2027-01-12` | Track 0 admin/ops readiness and Checkpoint 1 class registration & ensemble launch issues |
| `Registration Reports & Schedule` | `2027-02-28` | Checkpoint 2–3 registration tables/CSV exports and one-off scheduling handoff (`#495`) |
| `Post-Launch / Backlog` | — | Post-launch performance tuning (`#496`), reaper packaging (`#498`), and deferred/tracking issues |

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
