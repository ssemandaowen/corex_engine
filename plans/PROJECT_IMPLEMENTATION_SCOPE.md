# CoreX — Project Implementation Scope & Progress Tracker

**Snapshot date:** 2026-11-28  
**Project owner / approval authority:** Owen Ssemanda  
**Repository:** `C:\Users\SBUM\Desktop\corex`  
**Purpose:** One readable view of the product scope, implementation order, current gaps and completion criteria.

> **How this document fits the planning system**
> - This is the owner-facing project scope and progress index.
> - `plans/ROADMAP.md` remains the formal phase/workstream authority: IDs, dependencies, WIP limit, approvals and merge status.
> - `plans/architecture/` contains the architecture contracts. The implementation flow is mapped in `plans/architecture/COREX_IMPLEMENTATION_FLOW.md`.
> - `plans/tasks/` contains the detailed task acceptance evidence. `plans/KNOWN_ISSUES.md` records unresolved defects and blockers. `plans/decisions.md` records locked decisions.
> - This file does not override those sources or mark a task DONE merely because files exist.

---

## 1. Product completion definition

CoreX is complete when a user can safely create and manage accounts, configure independent data and execution connections, run strategies in PAPER and LIVE, backtest strategies on controlled datasets, inspect accurate account state and reports, and rely on durable accounting and recoverable execution history.

The product must support:

- **Modes:** PAPER, LIVE and BACKTEST, with strict isolation.
- **Asset classes:** FX, Crypto and Equities.
- **Data:** multiple data connectors per account, including multiple connections of the same provider; source-aware sessions and historical datasets.
- **Execution:** one authority for strategy, Socket_X and manual commands; provider adapters behind stable contracts.
- **Strategies:** class-based authoring, compile/validation, lifecycle, indicators, parameters, runtime control and telemetry.
- **Accounts:** user-owned PAPER/LIVE accounts, account-scoped connections, safe archive/restore and exact connection selection.
- **Accounting:** journal-backed cash, positions/lots, fees, settlement, PnL, equity, exposure, margin and reconciliation.
- **Backtesting:** deterministic data, isolated run books, cancellation, progress, reports and export.
- **Console:** truthful overview, strategy workspace, runtimes, backtests, accounts and settings.
- **Operations:** authentication, authorization, event isolation, recovery, auditability, tests and deployment safety.

No UI value is authoritative if it is not backed by the server. No balance, fill, position, provider health or performance result may be fabricated.

## 2. Current repository snapshot

### What is present

| Area | Current evidence | Progress classification |
|---|---|---|
| Modular foundations | `corex-auth`, `corex-broker-contract`, `corex-market-data`, `corex-gateway`, `corex-accounts`, `corex-portfolio`, `corex-strategy-engine` exist | FOUNDATION PRESENT |
| Strategy package | Canonical Strategy package and package-owned template exist; P3 task still records final contract tests/PR review outstanding | PARTIAL |
| Accounts workspace | Account CRUD/default/archive/restore and account-owned connection management are implemented in the new console and backend | IMPLEMENTED; E2E ACCEPTANCE OPEN |
| Provider persistence | Connection ID, config version and resolver foundations exist in the dirty checkout; migrations 032–035 are authored but documented as unapplied | PARTIAL |
| Provider runtime | Runtime start now resolves an explicit account-owned data connection, creates a runtime-owned plugin adapter, performs provider-based warmup and source-aware event routing; durable desired-state persistence and exact restart restore remain open | PARTIAL — IN-MEMORY INTEGRATION COMMITTED; RESTART PERSISTENCE OPEN |
| Execution | Broker contracts/drivers exist, but one end-to-end ExecutionAuthority is not proven; Socket_X is not mounted through the approved shared path | BLOCKED |
| LIVE broker | MetaApi is documented as a structural skeleton; no real-money readiness claim is permitted | BLOCKED — KEEP LIVE DISABLED |
| Backtest package | `packages/corex-backtest` and engine adapters/tests exist | CORE PRESENT; CUTOVER BLOCKED |
| Accounting | Approved architecture and A0 discovery exist; no `corex-accounting` package or journal schema exists | DESIGN APPROVED; IMPLEMENTATION NOT STARTED |
| New console | `front_end_next/` scaffold and several views exist; Accounts and the Strategies ide workspace are implemented with focused tests; F0 realtime/browser acceptance remains open | PARTIAL |
| Runtime ownership | RuntimeRegistry atomic ownership work is merged in the historical baseline; additional recovery and lifecycle items remain | PARTIAL |
| Security | Auth and module-resolution work exists; strategy execution isolation and worker validation bypass remain open findings | BLOCKING SECURITY WORK |

### Working-tree warning — 2026-11-28

A scoped provider/runtime milestone was committed locally as `de33ad847fb9f6e3e694d57c983f48db795925e3` (`feat(market-data): add provider plugins and runtime isolation`). The commit contains 48 files covering the evidence-gated provider plugin registry, initial adapters, runtime-specific provider resolution and source-aware routing. It is not pushed. The remaining working tree is still dirty and contains unrelated changes; preserve them. Do not reset, clean, overwrite, switch branches or commit them as one bundle.

The rolling full-stack execution queue is `plans/tasks/COREX-FULL-STACK-EXECUTION.md`. It coordinates the remaining product work without overriding the formal roadmap or approval gates.

The current frontend-next dev process is running. Do not infer that the API is using every latest source change unless it has been deliberately restarted and verified.

## 3. Workstream status board

Statuses below describe the evidence in the current repository snapshot, not GitHub merge state.

| Workstream | Status | What is left before it can be called complete | Main records |
|---|---|---|---|
| A. Repository / release baseline | VERIFY FIRST | Inventory dirty changes by coherent workstream; reconcile branch, task records and roadmap; establish a safe checkpoint without destructive Git actions | `ROADMAP.md`, Git status |
| B. Strategy authoring | PARTIAL | Finish P3 contract tests and review; then P4 package repatriation; P5 legacy retirement; P6 risk/pipeline single-source work; handle approved D4/D5 decisions only | `P3-strategy-authoring-surface.md`, `ROADMAP.md` |
| C. Account & connection management | IMPLEMENTED / VERIFY | Authenticated browser acceptance; restart and verify current backend routes; prove selected account and archived/revoked states end-to-end | `ACCOUNTS-WORKSPACE-CLOSEOUT.md` |
| D. Provider runtime binding | PARTIAL — IN-MEMORY INTEGRATION COMMITTED | Persist exact data connection ID/settings version for restart recovery; add immutable settings-version resolution; prove concurrent same-provider/different-provider isolation; then pooling and legacy-path retirement | `tasks/COREX-FULL-STACK-EXECUTION.md` FSE-01/FSE-02; `KNOWN_ISSUES.md` §40; provider architecture |
| E. Shared execution & Socket_X | BLOCKED | Define and implement one ExecutionAuthority; bind authenticated account/runtime identity server-side; persist command/ack/fill lifecycle idempotently; mount Socket_X only as transport delegating to authority | `BROKER_RESOURCE_MODEL.md`, `BROKER_OWNERSHIP_AND_SOCKETX_AUDIT.md` |
| F. Accounting engine | DESIGN APPROVED / NOT STARTED | Complete A1 decisions; build pure domain package; add persistence/inbox/outbox adapters; integrate PAPER, LIVE and BACKTEST; reconcile and prove projections | `ACCOUNTING_ENGINE_ARCHITECTURE.md`, `ACCOUNTING-A0-DISCOVERY.md` |
| G. Backtest package integration | BLOCKED AT CUTOVER | Complete remaining Strategy/provider/progress/event/report/API composition; identity-only dataset queue contract; verify equity model; wire worker; prove cancellation and route compatibility before switching production path | `BT-2.md`, `KNOWN_ISSUES.md` §17 |
| H. Backtest corrections & console | WAITING ON G | After cutover parity acceptance, correct known simulation/job/report defects with expected-difference tests; only then migrate Backtest UI to frozen result contracts | `BT-3.md`, `BT-4.md` |
| I. New console F0 | PARTIAL | Sign-in/session acceptance; ticketed WS upgrade, replay, reconnect, session revocation and subscription restoration; authenticated browser review | `FRONTEND_CONSOLE_BUILD_PLAN.md`, `FRONTEND_F0_CONTRACT_INVENTORY.md` |
| J. Console feature completion | PARTIAL | Strategies workspace is implemented against the real engine API (authenticated browser acceptance still open); complete Runtimes, Backtests, Overview and Settings against stable server contracts; Accounts visual/E2E acceptance; no invented data | `FRONTEND_CONSOLE_BUILD_PLAN.md`, `STRATEGIES-WORKSPACE-CLOSEOUT.md` |
| K. Runtime / engine reliability | PARTIAL | Verify B9 recovery stop race, lifecycle cleanup/listener ownership, status-source consistency and remaining E2–E5 work | `ROADMAP.md`, `KNOWN_ISSUES.md` |
| L. Security & production hardening | BLOCKING | Threat-model and isolate strategy execution; close worker validation bypass; verify auth/session fail-closed behavior, account-scoped events, audit trail, migrations and deployment recovery | `KNOWN_ISSUES.md`, security task records |

## 4. Recommended implementation flow

This is the delivery order I recommend from the dependencies and risk already documented. It is not permission to bypass the formal two-workstream limit or the approval gates in `ROADMAP.md`.

### Phase 0 — Protect and reconcile the current implementation

**Goal:** Know exactly what is in the current working tree before adding more work.

- [ ] Preserve all current modified and untracked files.
- [ ] Group the dirty changes into coherent workstreams: runtime/engine, providers/accounts, backtest, strategy, frontend, architecture/plans.
- [ ] Compare each group with its task file and acceptance evidence.
- [ ] Identify which changes are complete, partial, experimental or unrelated.
- [ ] Reconcile the formal roadmap statuses and the current branch/PR reality.
- [ ] Create safe checkpoints only after reviewing the grouped diffs; no blanket commit.

**Exit gate:** every changed area has an owner, task/issue reference, evidence and a safe next action.

### Phase 1 — Make identity, execution and security safe

**Goal:** No command can trade under an identity supplied or changed by an untrusted client, and no adapter can report a fake fill.

- [ ] Resolve token claim consistency across HTTP and WebSocket authentication.
- [ ] Bind Socket_X sessions to an authenticated user and server-resolved account/runtime; ignore client-asserted mode/runtime ownership.
- [ ] Establish the single ExecutionAuthority for strategies, Socket_X and manual orders.
- [ ] Ensure broker acknowledgements are not treated as fills; require confirmed execution evidence.
- [ ] Make order/fill ingestion durable, idempotent and retryable; persistence failure must not disappear in a log.
- [ ] Verify MetaApi adapter against its real API or keep it unavailable; LIVE remains disabled until real conformance tests pass.
- [ ] Address SEC-01 strategy execution isolation and SEC-03 worker validation bypass before untrusted strategy code is considered production-safe.
- [ ] Remove the retired MT5 bridge paths only through the approved migration; do not replace them with another hidden legacy transport.

**Exit gate:** one authenticated execution path, no false success, durable execution lifecycle, and security review evidence. LIVE stays disabled until the broker-specific gates in the resource model pass.

### Phase 2 — Finish account-owned provider runtime resolution

**Goal:** A runtime/job uses exactly the connections selected for its account, not a global active provider.

- [ ] Review migrations 032–035 against current schema and dirty changes; obtain explicit approval before applying.
- [ ] Propagate account ID, data connection ID, execution connection ID and settings version in runtime/job creation contracts.
- [ ] Resolve and freeze immutable, secret-free provider configuration snapshots at runtime/job start.
- [ ] Keep decrypted credentials server-side and out of jobs, events, reports, logs and frontend state.
- [ ] Replace process-wide provider selection with isolated provider instances/sessions and explicit session ownership.
- [ ] Route ticks/bars with provider, connection, runtime, instrument and timestamp provenance.
- [ ] Support concurrent runtimes using different connections, including two connections of the same provider.
- [ ] Add provider-specific probe/health/capability states; CONFIGURED must not mean CONNECTED or HEALTHY.
- [ ] Verify historical data, live subscriptions, reconnect, cleanup, rate limits and no silent source mixing.

**Exit gate:** two concurrent runtimes can safely use distinct configured sources and the correct source is provably consumed by each runtime/job.

### Phase 3 — Build the accounting domain and journal

**Goal:** Every financial state shown by CoreX is derived from durable, auditable records.

**A1 decisions before implementation**
- [ ] Reporting/functional currency and multi-currency book rules.
- [ ] Instrument identity, denomination, precision, scale and rounding rules for FX, Crypto and Equities.
- [ ] PAPER funding/opening-balance event semantics.
- [ ] Broker execution identity, deterministic PAPER IDs and idempotency scope.
- [ ] Reversal, correction, bust and reconciliation semantics.
- [ ] Legacy history/position migration and ambiguous ownership policy.
- [ ] Decimal library and PostgreSQL NUMERIC range/scale.
- [ ] Transaction serialization, inbox/outbox and projection rebuild strategy.

**Implementation**
- [ ] Create pure `packages/corex-accounting` domain contracts and tests (no DB, Express, broker SDK or frontend imports).
- [ ] Add engine-owned PostgreSQL repositories, migrations, transactions, inbox/outbox and account/book serialization.
- [ ] Implement immutable double-entry journal posting, per-denomination balancing, reversals and idempotency.
- [ ] Implement lot movements, settlement classifications, fees, financing and corporate-action extension points.
- [ ] Build rebuildable cash, position, equity, exposure, margin and PnL projections with valuation provenance/staleness.
- [ ] Integrate PAPER first, then LIVE broker events/reconciliation, then isolated BACKTEST run books.
- [ ] Reconcile old history additively; do not guess account ownership or delete legacy records.
- [ ] Expose broker-resource state endpoints from accounting projections, not mutable account balance fields.

**Exit gate:** deterministic replay/rebuild, balanced journals, duplicate-event protection, multi-currency tests, PostgreSQL concurrency tests and adapter reconciliation evidence.

### Phase 4 — Complete the backtest package cutover

**Goal:** Use the package runner safely without changing the accepted legacy behavior accidentally.

- [ ] Finish StrategyPort lifecycle composition, including runtime attachment and logger behavior.
- [ ] Finish exact provider resolver/adapter composition using the account-owned connection snapshot from Phase 2.
- [ ] Change route/queue/worker to identity-only dataset references; never queue client-controlled filesystem paths.
- [ ] Compose progress/event/report ports and preserve authenticated user scoping.
- [ ] Freeze a versioned API/report compatibility contract for existing consumers.
- [ ] Validate mark-to-market equity and accounting semantics against approved golden reports.
- [ ] Prove AbortSignal cancellation, cleanup and persistence failure behavior.
- [ ] Switch worker to `runBacktest` only after all integration gates pass; keep legacy path available for differential evidence until acceptance.
- [ ] After accepted cutover, schedule BT-3 expected-difference corrections and BT-4 console contract migration.

**Exit gate:** differential parity, route/API compatibility, durable artifacts, cancellation, user isolation and worker integration all pass. Do not call the package production-active before this gate.

### Phase 5 — Finish the strategy engine and runtime orchestration

**Goal:** One canonical strategy lifecycle, clean ownership and reliable runtime telemetry.

- [ ] Close P3 with dedicated generated-template contract tests and PR review.
- [ ] Execute P4 repatriation of `utils/strategy` with consumer mapping and no permanent mirrors.
- [ ] Execute P5 legacy Strategy/BaseStrategy retirement only after P3/P4 and stored-strategy compile proof.
- [ ] Execute P6 risk single-source/dead pipeline work with latency evidence; risk remains engine-owned.
- [ ] Resolve remaining indicator parity/purity tasks individually; do not bulk-migrate families.
- [ ] Fix and verify B9 stop-during-recovery race and remaining warmup/lifecycle defects.
- [ ] Schedule E2/E3/E4/E5 extractions only when their dependencies and WIP capacity allow.
- [ ] Keep RuntimeRegistry as the only runtime lifecycle owner.

**Exit gate:** one canonical Strategy API, one runtime owner, no duplicate risk/execution path, and lifecycle recovery tests pass.

### Phase 6 — Complete the replacement console

**Goal:** A reliable operator interface over stable server contracts.

- [ ] Finish F0 authenticated session and ticketed WebSocket lifecycle first.
- [ ] Accounts: complete authenticated visual review and end-to-end connection selection/health.
- [ ] Strategies: list/create/edit/validate/compile and safe delete/confirmation flows — implemented in `front_end_next` with typecheck/build/tests passing; authenticated browser acceptance pending.
- [ ] Runtimes: account-scoped start/stop, live telemetry, candles/events, clear error and empty states.
- [ ] Backtests: datasets, run configuration, progress/cancel, reports, charts and artifact export after BT-2/BT-4 contract gates.
- [ ] Overview: real system/feed/runtime health, latency and resource metrics.
- [ ] Settings: account-aware defaults and safe notification/provider configuration; no secret readback.
- [ ] Verify route changes, reconnect snapshot refresh, no duplicate sockets, no hidden polling and no fake data.
- [ ] Keep legacy `front_end/` until replacement cutover acceptance; do not let UI convenience alter backend ownership.

**Exit gate:** authenticated browser acceptance for all six destinations, responsive loading/error/empty states, stable WS reconnect and API contract tests.

### Phase 7 — Production readiness

- [ ] Complete route/auth/role/schema inventory and close high-risk write-route validation.
- [ ] Review database migrations, backups, rollback and data-retention policy.
- [ ] Verify audit logs, secrets handling, rate limits, account isolation and event authorization.
- [ ] Run targeted package tests, integration tests, DB tests and end-to-end workflows.
- [ ] Run real-provider conformance tests with test/sandbox accounts; no real-money tests without explicit approval.
- [ ] Verify startup/shutdown, worker recovery, cancellation, reconnect, process restart and data rebuild.
- [ ] Establish supported deployment topology and shared ticket/ownership storage before multi-process scaling.
- [ ] Publish release notes and a known-limitations list; enable LIVE only after every LIVE gate is accepted.

## 5. Dependency overview

```text
Phase 0: Preserve + reconcile current checkout
   |
   v
Phase 1: Identity + execution authority + security
   |
   +-----------------------------+
   |                             |
   v                             v
Phase 2: Account/provider       Phase 5: Strategy/runtime
        runtime binding                  completion
   |                             |
   +--------------+--------------+
                  |
                  v
          Phase 3: Accounting
                  |
          +-------+--------+
          |                |
          v                v
   Phase 4: Backtest   Phase 6: Console
       cutover          feature completion
          |                |
          +-------+--------+
                  |
                  v
          Phase 7: Release
```

The diagram is a recommended dependency flow, not a claim that every phase must be serialized. Only the formal roadmap determines which two workstreams may be open at once.

## 6. What counts as DONE

A workstream is DONE only when all applicable conditions are met:

1. Its architecture boundary is respected.
2. Its task acceptance criteria are checked with actual evidence.
3. Focused tests pass; integration tests cover the real composition boundary.
4. Failure paths, retries, cancellation and cleanup are tested where relevant.
5. API/event contracts and migration impact are verified.
6. No unresolved blocker is hidden in a UI or log.
7. Documentation, `KNOWN_ISSUES.md` and `ROADMAP.md` are updated.
8. Changes are reviewed and merged according to the repository workflow.
9. Real provider/DB/browser verification is clearly distinguished from mocked/unit tests.

## 7. Progress update template

Use this at each checkpoint; update this file only with evidence:

- **Checkpoint/date:**
- **Workstream / task ID:**
- **Status:** NOT STARTED / IN PROGRESS / BLOCKED / VERIFY / DONE
- **Implemented:**
- **Verified:** exact command or workflow and result
- **Not verified:**
- **Blockers / decisions needed:**
- **Next smallest deliverable:**
- **Files / PR / commit:**

## 8. Immediate next actions

1. **Do not start a new broad refactor yet.** First reconcile and preserve the current dirty checkout (Phase 0).
2. Build a file-level map of the uncommitted changes into the workstreams above; identify partial work that must be completed or documented.
3. Select the first bounded safety-critical task from Phase 1, with its own task record and acceptance tests.
4. Keep provider runtime binding and accounting as the next major product foundations; the UI must wait for their real contracts.
5. Do not enable LIVE, apply migrations, mutate account data, delete legacy history or cut over the backtest worker without the explicit gates above.

---

**Primary references:** `plans/ROADMAP.md`; `plans/architecture/COREX_IMPLEMENTATION_FLOW.md`; `plans/architecture/ACCOUNTING_ENGINE_ARCHITECTURE.md`; `plans/architecture/BROKER_RESOURCE_MODEL.md`; `plans/architecture/MARKET_DATA_EXECUTION_SOCKETX_BACKTEST_PROPOSAL.md`; `plans/tasks/ACCOUNTS-WORKSPACE-CLOSEOUT.md`; `plans/tasks/ACCOUNTING-A0-DISCOVERY.md`; `plans/tasks/BT-2.md`; `plans/tasks/P3-strategy-authoring-surface.md`; `plans/FRONTEND_CONSOLE_BUILD_PLAN.md`; `plans/KNOWN_ISSUES.md`.
