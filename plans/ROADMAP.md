# CoreX — Active Roadmap

> Single active roadmap. Last updated: 2026-12-20
> Owner: Owen Ssemanda (Apex Trait Ltd.) — approval authority
> Scope: phase order, task IDs, dependencies, status, approval gates
> Status dashboard of record: this file. `plans/STATUS.md` is superseded (banner only, history).
> Historical roadmap: `plans/COREX_DEVELOPMENT_PLAN.md` (banner only; do not update).
> Workflow rules: `plans/AGENT_WORKFLOW.md`. Decisions: `plans/decisions.md`. Issues: `plans/KNOWN_ISSUES.md`.

Baseline statuses, branches, PR numbers and SHAs were refreshed against Git and GitHub on 2026-11-22 (`origin/main` = `f71fdfcfd7f2241c1d7ac337caff7916e7523c9b`). On 2026-11-22 Owen approved Claude's complete `Refined proposal v2.md` as the planning baseline for strategy, provider and backtest design. This approval does not schedule implementation or waive dependencies, unknowns, roadmap rules or stage-specific gates.

---

## 1. Rules

1. **The repository is the only source of truth.** Chat advice (any agent, any reviewer) counts only
   after it has been written into a task file under `plans/tasks/` or into a row of this roadmap.
2. **Reviewers are reviewers.** ChatGPT, Gemini and Claude may review; they never approve. A plan is
   approved only by Owen, and the approval is recorded here (row status + date + PR).
3. **At most two workstreams open at a time.** Only phase/stage workstreams count toward the limit:
   rows in section 3 with an ID of `ROADMAP`, `STAGE-n`, `E-n` or `P-n`. Backlog items (B-series)
   and completed workstreams do not count.
4. **One PR per phase.** Phases do not share PRs. No merging before review. A PR that completes a
   workstream updates its row in this file in the same PR.
5. **Old audits live in `plans/archive/`** with a supersession header. They are history, not authority.
6. **No new task file is created for a workstream until it starts.** Until then the row says
   "task file created when the workstream starts".
7. **Folder recomposition is derived, never improvised.** No folder moves before E1's caller
   inventory is approved, and P7/P8 execute it.
8. **Scope changes need Owen.** Any change to a protected boundary (`AGENTS.md` §11) stops the work.

## 2. Locked decisions (do not reopen without Owen)

> L8–L9 are taken from `AGENTS.md` and the merged Stage 2 work. L10 was clarified and superseded by owner-approved L11–L17 on 2026-12-20.

| # | Decision |
|---|---|
| L1 | Forward-only strategy lifecycle: no legacy adapter path. `utils/BaseStrategy.js` and the legacy `adapt()` path are deleted, not shimmed. |
| L2 | Lifecycle vocabulary is `onStart` / `onBar` / `onTick` / `onFill` / `onStop` (DeclarativeStrategy). |
| L3 | No DSL. Strategies are classes; no new authoring language. |
| L4 | No new configuration framework. Reuse the existing config/settings services. |
| L5 | Risk logic stays in the engine. There is no standalone `corex-risk` package. |
| L6 | Packages own domain logic; the engine coordinates (orchestration only). |
| L7 | Folder recomposition comes last, derived from the register produced by E1 and executed by P7/P8. |
| L8 | Runtime identity is `userId::strategyName::symbol::mode` (`AGENTS.md` §7.6, unchanged). |
| L9 | `RuntimeRegistry` is the single authoritative runtime owner (Stage 2, PR #63). No second ledger. |
| L10 | Mode vocabulary remains `Backtest` / `Paper` / `Live`; `BrokerContract` → `BaseBroker` → `RuntimeBrokerFactory` is a compatibility/composition path during migration, not the target domain abstraction. Superseded by L11–L17. |
| L11 | Connector plugins are installed/versioned at server scope by an administrator; users create configured connections. Migration 042's user-scoped records are transitional pending evidence-backed conversion/removal. |
| L12 | Connector integration is capability-based: `MarketData`, `OrderExecution`, `AccountReader`, `DealHistory`. Runtime data and execution connections are selected independently and pinned. |
| L13 | Financial authority: CoreX Accounting for PAPER/BACKTEST; broker custody balance and broker-reported margin for LIVE, with CoreX maintaining an auditable shadow ledger and reconciliation breaks. |
| L14 | `packages/corex-accounting/src/settlement.js` is the sole settlement domain implementation, but requires leveraged semantic rewrite; adapter posting duplication is retired after mapping. |
| L15 | Durable accounting inbox is the immutable financial-event record; a worker is only an executor. PAPER ordering is deterministic; LIVE requires late-arrival-safe broker cursor/event ordering before execution. |
| L16 | Connectors are trusted server-installed code with scoped access; strategies are untrusted and require restricted process/container isolation. gVisor is optional hardening. |
| L17 | PAPER end-to-end is the first accounting proof, including funding, restart, admin visibility, boot-owner logs, schema-driven settings and WebSocket diagnostics. |

## 3. Planned sequence (dependency order)

| Order | ID | Title | Status | Depends on | Branch / PR | Task file | Notes |
|---|---|---|---|---|---|---|---|
| 1 | STAGE-1 | Dataset upload multipart fix with a genuine regression test | IN PROGRESS — isolated repair prepared | — | `fix/stage1-multipart-repair-20261220` / replacement PR pending | `plans/tasks/STAGE-1-dataset-upload-multipart.md` | Clean branch prepared from current main snapshot `a4083cefa8f181d537bf5bcdef8ba0e28cee2305`. The Axios client fix, real-client XHR regression test and task/roadmap records are isolated; package-lock remains excluded. Regression harness passed 1/1 using existing frontend dependencies; `node --check` and `git diff --check` pass. PR #79 remains open but unmergeable (45 commits behind, `mergeable_state=dirty`, `rebaseable=false`, no review/CI); do not merge it. Replacement PR is pending commit/push authorization and review. |
| 2 | ROADMAP | Consolidate plans into this single roadmap | DONE | — | PR #64 | — | Merged as `20bad625434dcbefcd7bea2a5d389ff887159d82`; this document is the active roadmap. |
| 3 | E1 | `engine.js` caller inventory and ownership mapping — **INVENTORY ONLY** | DONE | ROADMAP reviewed | `docs/engine-e1-final-report` | `plans/tasks/ENGINE-02B-E1.md` | **Complete — report: `plans/Audit/ENGINE-02B_E1_engine_inventory.md`** (all seven questions answered, 26 CONFIRMED / 4 INFERRED / 3 UNKNOWN, eight prior findings re-verified). It does NOT repoint any caller; repointing happens inside E2–E4 (and E5), each PR moving only its own methods and separately approved. Implementation handoff is **proposed work, not approved**: four P0 correctness defects (recovery result check, recovery identity space, `stop()` leaves runtimes/timers/listeners, listener leak per restart), three P1 extractions that map to E2/E3/E4, and one P1 blocked on a product decision (warmup cache revive-vs-delete). |
| 4 | P1 | Instance-safety guard (`assertSafeInstance` in `corex-strategy-engine`) | DONE | STAGE-1 PR opened (#79) | `fix/strategy-instance-safety-guard` / PR #80 (MERGED) | `plans/tasks/P1-instance-safety-guard.md` | Accepted by Owen and squash-merged 2026-11-20 as `a2c1fc7e5087d2a9d67eda4d70f597fd08fbcf4c`. Verification: package 12 suites / 125 tests; root compiler + loader/recovery 2 suites / 17 tests. Post-construction integrity guard only, not a sandbox. B3 subsequently merged; P2 is now active. |
| 5 | B3 | Strategy module-resolution boundary + exact strategy-module allow-list | DONE | P1 (DONE, PR #80); Stage 2 (DONE, PR #63) | `fix/security-corex-strategy-engine` / PR #57 (MERGED 2026-11-21) | Merged into `main` as `1f39d1fd87cba7d2b569c4120ddf16400b11878a`. Full repository verification: 67 suites / 766 tests passed. B3 restricts the injected CommonJS `require` channel only; SEC-01 execution isolation remains separate. P2 subsequently merged; P3 is now active. See `plans/tasks/B3-sandbox-module-resolution.md`. |
| 6 | P2 | Remove `StrategyContract` from the canonical Strategy path; move `getStateSnapshot`, `__corexApi`, symbol normalization into the `Strategy` base class | DONE | P1 (DONE); B3 (DONE) | `fix/p2-strategy-contract-retirement` / PR #82 (MERGED) | Merged as `f71fdfcfd7f2241c1d7ac337caff7916e7523c9b`. Full verification: 79 suites / 947 tests. Legacy `BaseStrategy` remains for P5; canonical Strategy path no longer uses StrategyContract. |
| 7a | E2 | `StrategySupervisor` extraction | LATER | E1 approved | task file created when the workstream starts | task file created when the workstream starts | Fixes the `STATE_CHANGED` listener leak and recovery timers that survive `stop()`. |
| 7b | E3 | Banner + wiring extraction | LATER | E1 approved | task file created when the workstream starts | task file created when the workstream starts | Wiring stays at construction time. |
| 7c | E4 | Telemetry extraction | LATER | E1 approved | task file created when the workstream starts | task file created when the workstream starts | E2/E3/E4 are parallel-safe with P-phases subject to rule 3. |
| 8 | P3 | Authoring surface: template into the package, scripts, `::demo` + orphan runtime row cleanup | IN PROGRESS | P2 (DONE) | `fix/p3-strategy-authoring-surface-20261220` / PR pending | `plans/tasks/P3-strategy-authoring-surface.md` | P3-only branch prepared from current main. Verification on 2026-12-20: compiler/template compatibility suite 5/5 PASS and dedicated `StrategyTemplate.test.js` contract/behavior suite 7/7 PASS; modified JS syntax checks and diff check pass. The unrelated BaseStrategy allowlist assertion was excluded because it is outside P3 and current main still permits that legacy specifier. `::demo` deletion remains gated by D4 explicit owner approval; indicator parity/purity follow-ups remain in `plans/KNOWN_ISSUES.md` §2 and package `docs/KNOWN_ISSUES.md`. |
| 9 | P4 | Repatriate `utils/strategy` | LATER | P2 (DONE); scheduled after P3 | task file created when the workstream starts | task file created when the workstream starts | Owen selected P3 then P4. The stages are technically independent after P2; this is the chosen delivery order. Repoint consumers to package-owned logic, remove mirrors/shims, and inspect D5 ownership without deleting BaseStrategy (P5). |
| 10 | P5 | Delete legacy (`BaseStrategy`, legacy `utils/strategy`, security allowance) | LATER | P3, P4 | task file created when the workstream starts | task file created when the workstream starts | The `IncrementalIndicators` test MIGRATES to the package; it is not deleted. |
| 11 | E5 | Warmup consolidation into one owner (`engine.warmupStrategy` vs `RuntimeLifecycle._warmup`) | LATER | P5, D3, D9 | task file created when the workstream starts | task file created when the workstream starts | D9 decides the single owner. |
| 12 | P6 | Risk single-source + dead pipeline removal | LATER | P5 | task file created when the workstream starts | task file created when the workstream starts | D1, D6. A latency benchmark is required as evidence. |
| 13 | STAGE-3 | Stage 3 — WebSocket stage | UNCONFIRMED | Owen confirmation of status | — | task file created when the workstream starts | Status is not confirmed in any repository record. Owen to confirm before this row is scheduled. |
| 14 | STAGE-4 | Stage 4 — Dataset resource model | UNCONFIRMED | Owen confirmation of status | — | task file created when the workstream starts | Blocks the data-acquisition part of the `backtestManager` split (P7). |
| 15 | P7 | Recomposition: `backtestManager` split; `StrategyLoader` facade collapse into `engine/strategyLoader.js` | LATER | P5, P6, STAGE-4 | task file created when the workstream starts | task file created when the workstream starts | ENGINE-03 implementation half; split `backtestManager` inside `engine/` using the E1 register (L7), not a new package. Requires BT-1, P5, P6, STAGE-4 confirmation, and B1/B2 reconciliation. See approved Claude v2 planning baseline below. |
| 16 | P8 | Boundary enforcement (`madge` / `dependency-cruiser` rules) | LATER | P5, P6 | task file created when the workstream starts | task file created when the workstream starts | Rule set derived from P7's register. |
| 17 | ENGINE-02B-P0-1 | Recovery correctness: exact runtime target, `result.ok` check, attempt counter across recovery's own `STOPPED` | DONE | E1 (DONE, `467e79c`) | `fix/engine-recovery-correctness` / PR #66 (MERGED) | `plans/tasks/ENGINE-02B-P0-1.md` | Merged as `da7dfd63f1c94c2d7657945ef91635f8808b9639`. Verification: 12 recovery tests passed; full suite 61 suites / 673 tests. B9 remains a separate follow-up. |
| 18 | P0-03 | Frontend architecture, performance and behavior audit — inventory only | LATER | Current frontend baseline verified | task file created when the workstream starts | `plans/tasks/P0-03-frontend-architecture.md` | Existing READY audit specification. Not an active workstream yet; starts only when one of the two current workstreams closes. Must map data/state/API/WS ownership, inactive-view view work, polling, render pressure, bundle loading, charts, UI states and measured resource baselines. No implementation in the audit. |
| 19 | PAPER-01 | PAPER leveraged-accounting vertical slice | NEXT | Architecture D1–D7 and gap analysis G1–G12 recorded; starts when an active workstream slot becomes available | task file created when the workstream starts | task file created when the workstream starts | Implement one complete PAPER path: funding/deposit/withdrawal, funded-capital start gate, leveraged settlement and lots, restart valuation, admin/tenant runtime visibility, owner-attributed restore logs, schema-driven settings and WebSocket diagnostics. Replace obsolete spot-semantic tests. Do not start until roadmap capacity opens and the acceptance plan is created. LIVE remains disabled. |
| SX-1 | Server-installed plugin catalogue, capability SDK, user-owned connections, isolated strategy runtime and standardized Socket_X command dispatch | APPROVED — NOT STARTED; architecture revised 2026-12-20 | Owen approval 2026-12-13; revised decisions D1–D7 | `r2/runtime-correctness-and-security` / task PR pending | `plans/tasks/PLUGIN-ARCHITECTURE.md` | Supersedes user-scoped plugin installations. Admin/deployment installs connector packages; users configure connections. Capability ports are MarketData, OrderExecution, AccountReader and DealHistory. MT5/OANDA/REST/FIX/custom remain connector implementations, not core types. Strategies are untrusted; connectors are trusted server code with scoped access. |

### 3A. Owner-approved architecture revision — 2026-12-20

Decision record: `plans/architecture/CONNECTOR_ACCOUNTING_PAPER_DECISIONS_2026-12-20.md`; detailed rationale appended to `plans/decisions.md`.

Evidence gap analysis: `plans/Audit/CONNECTOR_ACCOUNTING_PAPER_GAP_ANALYSIS_2026-12-20.md` (G1–G12). Architecture decision and static gap analysis are recorded; PAPER implementation remains NEXT, not started, pending capacity review and task acceptance plan.

- L10 is narrowed: BrokerContract/BaseBroker/RuntimeBrokerFactory remain compatibility/composition surfaces during migration, not the target polymorphic domain interface. L11–L17 record server-installed plugins, capability ports, mode-specific financial authority, the settlement rewrite, inbox/ordering, trust boundaries and PAPER-first delivery.
- Migration 042 (`042_user_plugin_installations`) is transitional, not accepted as the target ownership model. Owner reports the latest boot log showed it applied. Do not drop/convert it until the migration ledger, all readers/writers, data backfill and rollback are verified. No database action is authorized.
- The settlement survivor is `packages/corex-accounting/src/settlement.js`, but this is a semantic rewrite, not a wiring task. Audit existing tests for old spot-style assumptions before implementation.
- PAPER vertical-slice acceptance must cover deposits/withdrawals; funded-capital start gate independent of live valuation; restart with an open position preserving lots/open time/usable equity; admin visibility of other users’ runtimes without tenant leakage; boot-restoration logs with owner; backend-schema-driven settings UI; WebSocket heartbeat/sequence/reason-code diagnostics and reconnect snapshot.
- Delivery gate: architecture record first (DONE), evidence-based gap analysis second (NEXT), PAPER implementation third. PAPER workstream may start only after the gap report and roadmap capacity review; no current active workstream is displaced by this decision. LIVE remains disabled.

### Completed workstreams (for traceability)

| ID | Title | Status | Merged | PR | Notes |
|---|---|---|---|---|---|
| ROADMAP | Consolidate plans into this single roadmap | DONE | `20bad625434dcbefcd7bea2a5d389ff887159d82` | PR #64 | Active roadmap and planning consolidation merged 2026-11-14. |
| ENGINE-01 P0 | Baseline persistence fix + characterization tests | DONE | `8dd6048` | PR #62 | 59 suites / 626 tests baseline. |
| ENGINE-01 S2 | Atomic runtime ownership | DONE | `e2f8f271a954dc2c426d5f43f059cdd6502f04c2` | PR #63 | 60 suites / 661 tests. Record: `plans/Audit/ENGINE-01_STAGE_2_RUNTIME_OWNERSHIP.md`. |
| P3-04 | Broker folder ownership cleanup | DONE | `36316b1` | PR #61 | Also on the Stage 1 branch as `7401e35` (same content, different SHA). |
| P1 | Strategy instance-safety guard | DONE | `a2c1fc7e5087d2a9d67eda4d70f597fd08fbcf4c` | PR #80 | Accepted by Owen 2026-11-20; 12 package suites / 125 tests and 2 root compiler/loader suites / 17 tests passed. Task: `plans/tasks/P1-instance-safety-guard.md`. |
| B3 | Strategy module-resolution boundary + exact allow-list | DONE | `1f39d1fd87cba7d2b569c4120ddf16400b11878a` | PR #57 | Merged 2026-11-21; full repository verification 67 suites / 766 tests. Task: `plans/tasks/B3-sandbox-module-resolution.md`. |
| P2 | StrategyContract retirement and canonical Strategy ownership | DONE | `f71fdfcfd7f2241c1d7ac337caff7916e7523c9b` | PR #82 | 79 suites / 947 tests; task: `plans/tasks/P2-strategy-contract-retirement.md`. |
| ENGINE-02B-P0-1 | Recovery correctness | DONE | `da7dfd63f1c94c2d7657945ef91635f8808b9639` | PR #66 | 12 recovery tests; full suite 61 suites / 673 tests. Task: `plans/tasks/ENGINE-02B-P0-1.md`. |
| ENGINE-01A | Legacy strategy path removal — read-only impact report | DONE | pending this PR | — | `plans/Audit/ENGINE-01A_legacy_strategy_removal_report.md`; decision support only, nothing implemented. |

## 4. Workstreams (parallel view)

### ENGINE-02A — strategy package hardening

| ID | Title | Status | Depends on |
|---|---|---|---|
| P1 | Instance-safety guard | DONE | STAGE-1 PR #79 opened; merged PR #80 |
| P2 | Remove `StrategyContract` from canonical Strategy path; move state/API/symbol normalization | DONE | P1, B3 (both DONE) |
| P3 | Authoring surface (template, scripts, `::demo` cleanup) | IN PROGRESS | P2 |
| P4 | Repatriate `utils/strategy` | LATER | P2; scheduled after P3 |
| P5 | Delete legacy strategy path | LATER | P3, P4 |
| P6 | Risk single-source + dead pipeline removal | LATER | P5 |

### STRATEGY-API — R2 runtime correctness and security

| ID | Title | Status | Depends on |
|---|---|---|---|
| R2 | Lifecycle dispatch, warmup, shutdown/restart, state consistency, isolation and worker security (`plans/tasks/R2-runtime-correctness-and-security.md`) | DONE (evidence `19ec013`, PR #86) | R1 `1.0.0` (APPROVED) |
| R3 | Contract classification (M1) and generated four-view contract (M2) (`plans/tasks/R3-contract-classification-and-generation.md`) | IN PROGRESS | R2 DONE |

### ENGINE-02B — engine coordination cleanup

| ID | Title | Status | Depends on |
|---|---|---|---|
| E1 | `engine.js` caller inventory — **DONE**, report `plans/Audit/ENGINE-02B_E1_engine_inventory.md`; handoff proposed (4 P0 defects, E2/E3/E4, warmup decision) | DONE | ROADMAP |
| E2 | `StrategySupervisor` extraction (+ listener/timer fixes) | LATER | E1 |
| E3 | Banner + wiring extraction | LATER | E1 |
| E4 | Telemetry extraction | LATER | E1 |
| E5 | Warmup consolidation into one owner | LATER | P5, D3, D9 |

### ENGINE-03 — structure

| ID | Title | Status | Depends on |
|---|---|---|---|
| P7 | Recomposition (`backtestManager` split, `StrategyLoader` facade collapse) | LATER | P5, P6, STAGE-4 |
| P8 | Boundary enforcement (`madge` / `dependency-cruiser`) | LATER | P5, P6 |

### ENGINE-01 — runtime ownership

| ID | Title | Status | Depends on |
|---|---|---|---|
| ENGINE-01 P0 | Baseline persistence fix | DONE | — |
| ENGINE-01 S2 | Atomic runtime ownership | DONE | ENGINE-01 P0 |
| STAGE-3 | WebSocket stage | UNCONFIRMED | Owen |
| STAGE-4 | Dataset resource model | UNCONFIRMED | Owen |

## 4A. Approved design baseline — Claude v2 (2026-11-22; not scheduled)

Owen approved the complete `Refined proposal v2.md` as the planning baseline. This adopts its architecture recommendations and delivery design, but it does not create active workstreams, close the open decisions below, or authorize source changes. Stage labels are proposal labels until a workstream starts and receives a roadmap ID under rule 6.

### Governing architecture

- **Strategy ownership:** `corex-strategy-engine` owns Strategy, ctx, indicators, ParamSchema, validation, manifests and the strategy template. It must not own database, network or credentials and must not import `@utils/strategy` or `@core`.
- **Engine composition root:** `engine/` owns routes, jobs/workers, repositories, settings/config services, risk, RuntimeRegistry coordination and `backtestManager` until P7. It orchestrates; it does not duplicate package domain logic.
- **Execution:** `corex-broker-contract` retains BrokerContract, drivers, RuntimeBrokerFactory / `DRIVER_REGISTRY`, BacktestDriver and the shared fill simulation. Execution drivers do not own market data. Strategy, Socket_X and manual orders must ultimately pass through one application-level ExecutionAuthority; no implementation is authorized by this proposal.
- **Market data:** `corex-market-data` owns the data-provider contract/registry, pagination, FileDataProvider and proposed BarSource. It does not own execution, accounts or credential storage.
- **Credentials:** reuse `corex-auth` SecretsVault, `corex-accounts` ConnectionsService and existing config services. No second vault, credential table or configuration framework.
- **Backtest:** keep D7 unchanged. Split `backtestManager` inside `engine/` at P7. Reconsider `corex-backtest` extraction only after P7 is accepted; STAGE-4 remains UNCONFIRMED.
- **Registration:** keep independent data-side and execution-side registries. Reject the cross-domain Integration Catalog. A future Integrations view may be read-only over both registries.
- **Prohibitions and locked rules:** no live-selectable `oanda` or `mt5_bridge`; no new `corex-risk`; no second runtime ledger; no dynamic package/plugin loading; no change to the 5,000 default block size without separate evidence and approval.

### Strategy delivery design (proposed stages; not scheduled)

- **P2 is DONE** (PR #82, merged `f71fdfcfd7f2241c1d7ac337caff7916e7523c9b`). It removed StrategyContract from the canonical Strategy path and moved state snapshot / `__corexApi` / symbol normalization into Strategy. No BaseStrategy deletion in P2.
- **P3 and P4 are independent after P2.** P3 is selected and active: it moves the template into the package and repoints authoring scripts; `::demo` cleanup remains gated by D4. P4 repatriates `utils/strategy`, removes mirrors/shims and repoints consumers; D5 remains open and must be inspected. P4 follows P3 in the current delivery order.
- **P5** deletes the remaining legacy strategy path only after P3 and P4; move IncrementalIndicators tests into the package and prove every stored strategy still compiles.
- **P6** follows P5; risk remains engine-owned, D6 backtest risk parity is handled there, and dead pipeline removal requires D1/reference evidence plus a latency benchmark.
- **SH-1** headless StrategyHost (`runBars(strategy, barSource, broker)`) requires a new open decision and P5 completion. SH-2 look-ahead/warmup analyzers follow SH-1. SH-3 manifest conformance and hard caps follow B10 baseline; behavior-changing cap values require Owen approval. Multi-timeframe, indicator snapshot/restore, parity harness and static apiVersion remain deferred.

### Provider delivery design (PV stages; not scheduled)

- **PV-1:** static manifests/conformance for Twelve Data, Yahoo Finance and FileDataProvider; Paper and MetaApi execution entries are metadata-only. No factory behavior or registration change in this stage.
- **PV-2:** credential references `{scope,id}` resolved through existing configService / ConnectionsService; preserve environment fallback. Requires PV-1 and U-5/U-6 inspection.
- **PV-3:** additive per-backtest `dataSource: {providerId, credentialRef?}`, validated before job creation. If omitted, current behavior is unchanged. No change to global active provider.
- **PV-4:** per-runtime live data sessions remain deferred until separate approval of the data-session rule (rows 1, 3 and 8 of Claude's decision table), B4 and U-3. RuntimeRegistry owns handles; no second ledger, no LIVE failover.
- **PV-5:** read-only Integrations view only after PV-1 to PV-3; no config writes or secrets.
- Keep Decision 8's single global default historical provider and 5,000 default pagination block. The additive per-backtest `dataSource` override is approved; per-runtime live sessions are not approved. Manifest-specific `maxBarsPerRequest` metadata may describe provider limits but does not silently change the 5,000 default.

### Backtest delivery design (BT stages; not scheduled)

- **BT-1:** finish B10 read-only discovery, record reproducible performance/resource baseline and golden runs, and document `BacktestSpec`, `BarSource`, `ProgressEvent` and `BacktestResult`. No behavior change or package extraction.
- **BT-2:** P7 split of validation, data acquisition, simulation loop, analytics and persistence into engine-owned modules. Requires BT-1, P5, P6, STAGE-4 confirmation and B1/B2 reconciliation. Preserve fill simulation and golden metrics; coordinate artifact-first / row-last atomic persistence, cancellation and job-owned cleanup.
- **BT-3:** extraction to `corex-backtest` is not staged; it requires a later explicit reversal of D7 after P7 acceptance.

### Contract and lifecycle detail retained from Claude v2

- **Static manifests:** metadata fields are `id`, `version`, `axis` (`data` / `execution`), truthful capabilities, `credentialKeys` and `verified`. Runtime capability conformance must reject a manifest that over-claims implementation behavior. Execution-side manifests are metadata-only until the separate authority workstream.
- **Credential references:** `credentialRef` is `{scope,id}`; system scope resolves through `configService`, account scope through `ConnectionsService`, and user scope is permitted only if U-6 confirms the user-level table is live. Execution credentials are account-scoped only and never fall back to system credentials. BACKTEST receives no execution credential reference. Preserve the environment fallback until each consumer is migrated; no secret values in logs, descriptors or API output.
- **Data-source selection:** explicit backtest `dataSource` must validate provider ID, interval and bar count against the manifest before a job row is created. If omitted, today's result path remains unchanged. Inspect whether the existing 5,000 constant is a block size or total cap (U-4) before any limit change.
- **Live data-session proposal:** if separately approved later, session identity is `(runtimeId, providerId, credential scope)`; RuntimeRegistry owns the handles. A physical connection may be shared only for matching provider and credential, using reference counts. Stop/failure releases handles; B4 status flags reflect data availability; no automatic LIVE failover.
- **Strategy P4/P5 details:** P4 is one PR with two commits: repoint package/base-broker consumers and remove duplicate mirrors/shims, then repoint controller/scripts and remove legacy validator/manifest copies. P5 removes BaseStrategy, IndicatorAdapter, RuleChain, StrategySignalUtils, StrategyDevHelpers, StrategyContract and legacy resolver/security allowances only after P3/P4; migrate IncrementalIndicators tests and prove every stored strategy still compiles.
- **StrategyHost tooling:** SH-1 exposes only `runBars(strategy, barSource, broker)`, with stub-broker contract, golden-fixture parity and determinism tests; no engine import. SH-2 analyzers run as package tooling, never at runtime. SH-3 checks manifest-member conformance and applies caps derived from B10; caps default off until their behavior-changing values are approved.
- **Backtest contracts:** `BacktestSpec` records strategy/version, resolved parameters, dataset/provider reference, costs/slippage and risk settings with a stable idempotency hash. `BarSource` supplies typed chunks with monotonic timestamps, valid OHLC and typed failures. `ProgressEvent` is throttled/coalesced. `BacktestResult` is a compact summary plus artifact references and typed retryable/non-retryable failures.
- **Backtest BT-2 constraints:** split validation, acquisition, simulation, analytics and persistence into engine-owned modules; bound logs and progress, enforce source/memory/execution budgets, cancel at chunk boundaries, and remove only job-owned temporary files. Write artifacts to temporary paths and atomically rename; persist the report row last. No vectorized path, fill-simulation change or live execution access. Keep simulation time independent of wall clock.

### Scheduling and approval gates retained

- Current-checkout validation is recorded in `plans/reports/CLAUDE_V2_CURRENT_CHECKOUT_VALIDATION.md`. On 2026-11-22, P2 / PR #82 and ENGINE-02B-P0-1 / PR #66 were verified merged and reconciled to DONE. STAGE-1 / PR #79 remains OPEN; P3 is the second active workstream. No PV, BT or SH stage is scheduled.
- B11 / PROV-01 is retained as a review placeholder only. Do not create PV/BT/SH task files until the relevant stage actually starts. Working labels are not roadmap IDs; assign real IDs at start.
- P3 was selected and started after P2 completion. P4 remains the next strategy-engine workstream after P3, subject to its dependencies and Owen's approval. STAGE-3 and STAGE-4 status still require Owen confirmation.
- D1, D2, D4, D5, D6, D9 remain open. D3 and D8 remain governed by their existing roadmap entries. D7 stays unchanged. The separate live-session decision, terminal-protocol decision, StrategyHost decision and SH-3 cap values are deferred to their own gates.
- Before any stage starts, verify Claude's snapshot findings against the current dirty checkout, complete the applicable unknowns U-1 to U-12, preserve all pre-existing modifications, and create one bounded task/PR with explicit tests, migration, rollback and stop conditions.

## 4B. Strategy API standardization — R1 approved; R2 complete; R3 in progress (2026-12-12)

Owen approved **R0 architectural reconciliation** and **R1 contract design** on 2026-12-12. The target specification is **APPROVED at `1.0.0`** and is the implementation authority for R2–R7. **R2 (runtime correctness and security) is COMPLETE** with evidence on commit `19ec013` (branch `r2/runtime-correctness-and-security`, PR #86); P3 remains `IN PROGRESS`. **R3 (contract classification and generated contract) is IN PROGRESS**: the package contract, four views, generated JSON artifact, validator projection, docs coverage and authenticated manifest ETag are implemented and targeted tests pass. R4–R7 remain blocked until R3 acceptance.

- **R0 deliverable:** `plans/reports/R0_STRATEGY_API_RECONCILIATION.md`.
- **R1 deliverable:** `plans/architecture/STRATEGY_API_TARGET_ARCHITECTURE.md` (`1.0.0`, **APPROVED**).
- **R2 task/evidence:** `plans/tasks/R2-runtime-correctness-and-security.md` (ACCEPTED; RC/SEC/VAL evidence + regression baseline).
- **R3 task:** `plans/tasks/R3-contract-classification-and-generation.md` (IN PROGRESS; M1/M2 implementation and evidence recorded there; full package verification and owner acceptance remain outstanding).
- **R4 task:** `plans/tasks/R4-parameter-settings-consolidation.md` (IMPLEMENTATION IN PROGRESS; shared resolver/schema/patch consolidation and focused verification implemented; R3 owner acceptance gate remains unresolved).
- **Research evidence:** `plans/reports/STRATEGY_API_STANDARDIZATION_RESEARCH.md` is preserved unchanged. The OpenCode report is referenced by Owen but is not committed; it must be preserved (OD-10).

**Verified baseline (R0):** branch `engine/s0-safety-net`, HEAD `de33ad8`, `origin/main` `a4083ce`, merge base `1f39d1f`, divergence 5/3 (origin-only/branch-only), 255-entry dirty worktree. Legacy strategy paths: **0 on HEAD, 19 on `origin/main`**. `front_end_next/` is untracked. Key runtime and `Strategy.js` files are modified vs HEAD, so findings describe the worktree, not a clean commit.

**Status rules for this gate:**
- P3 remains `IN PROGRESS`. R2 is `DONE`; R3 is `IN PROGRESS`. P4/P5 remain `LATER`.
- The deletions already present on `engine/s0-safety-net` are **quarantined, unaccepted work**. P4/P5 may not be marked DONE, merged or extended without a merged PR and evidence that every stored strategy still compiles.
- No new strategy methods, context fields, commands or lifecycle hooks may be introduced during R3. Existing-surface classification (TAS §5) is the first R3 deliverable and gates contract generation.
- Runtime correctness (RC-01..RC-14) and security (SEC-01..SEC-07) are release acceptance requirements; R2 evidence is recorded on `19ec013`. PR #86 CI note: Kilo Code Review is `action_required` for account credits (not a code failure); Graphify checks are neutral/advisory.
- R3 acceptance requires classification evidence plus generated-contract drift tests; code alone does not close it.

**Current R3 checkpoint:** R3 implementation and its evidence corrections are committed on branch `r2/runtime-correctness-and-security`: `f6e8f2d` (generated contract), `cb896ae` (approved stability-enum alignment), `3387abc`, `e38998f` and `38984c2` (task evidence records). The branch is ahead of origin by five commits. The isolated implementation commit contains only the 15 initial R3 implementation/evidence files; the follow-up implementation commit contains only the generated contract, registry and conformance test. Accounting, Socket_X and mixed roadmap/handoff changes remain outside those commits. Final targeted verification passes (strategy-engine contract/parameter/validator set: 5 suites / 173 tests; manifest route: 1 suite / 14 tests). Full strategy-engine verification reports 106/110 suites and 702/706 tests passing: three tick-fed characterization suites fail on packet/context/timestamp mismatches, while the full-run benchmark threshold miss passes in isolation (7/7). Comparison with the pre-R3 checkpoint confirms no changes to the Strategy packet-processing, ContextBuilder, indicator-manager or kernel paths; the three tick-path failures remain separate runtime characterization debt and are not fixed or waived under R3. R3 remains IN PROGRESS pending Owen's owner review/acceptance. R4–R7 remain blocked until that approval.

## 5. Open decisions (D1–D9 remain OPEN; proposal approval does not silently close them)

| ID | Question | Recommendation (not approved) | Blocks |
|---|---|---|---|
| D1 | Delete `runPipeline`? | Delete after a reference check. | P6 |
| D2 | `symbols` as `string[]` only? | Yes. | P2 |
| D3 | `generateSignal` alias / dormant `strategyWorker` | If the worker migration is small, migrate it to `onMarketData`; else keep a time-bounded alias. | E5 |
| D4 | `::demo` runtime row | Delete, with Owen's explicit approval (needs before/after counts). | P3 |
| D5 | Owner of `Position` / `StrategyPositionManager` | Keep open; inspect `Strategy.js` and broker usage first. | P4 |
| D6 | Backtest risk parity | Shared risk-decision function with mode-specific context; separate task. | P6 |
| D7 | Backtest simulation package | Defer until after STAGE-4 / P7. | P7 |
| D8 | Owner of the strategy template | The strategy package. | P3 |
| D9 | Single warmup owner | Decide in E5. | E5 |

## 6. Backlog (side PRs, not phase work)

| ID | Title | Status | Notes |
|---|---|---|---|
| B1 | Backtest report filename safety | NEXT (work exists uncommitted) | Shared `safeFilename` helper used by the writer **and** the `backtestController` readers in the same change; reconcile with the P0 `_saveToFile` already on `main`; split the `_computeAnalytics` additions out. Present only in the Stage 1 dirty tree (`engine/backtestManager.js`, `engine/routes/backtestController.js`, `engine/services/userScope.js`); `safeFilename` does not exist on `main`. |
| B2 | `jobWorker.isNonRetryableError` | NEXT (work exists uncommitted) | Present only in the dirty tree (`engine/workers/jobWorker.js`, `test/job-worker-non-retryable.test.js`); not on `main`. |
| B4 | Runtime status flags (`marketDataAvailable` / `warmedUp` / `coldStart`) + stale reconciliation on restore | NEXT (work exists uncommitted) | Re-implement on Stage 2 code using the backup patch as the spec: `engine/core/runtime/RuntimeLifecycle.js`, `engine/core/runtime/RuntimeRegistry.js`, `engine/strategyLoader.js`. The dirty-tree versions are against pre-Stage-2 files and will not apply. |
| B5 | Ignore `repomix.xml` (2 copies) and `data/uploads/**` | NEXT | `main`'s `.gitignore` has only `repomix-output.xml`. Untracked artefacts: `repomix.xml`, `engine/core/repomix.xml`, `data/uploads/**`. |
| B9 | Stop-during-own-stop race in engine recovery (`B6`-`B8` unallocated) | IN PROGRESS — `fix/recovery-stop-request-marker` | A stop request for a strategy that lands while `_attemptRecovery` is awaiting `loader.stopStrategy()` — with the runtime already removed and no ledger record left — is indistinguishable from "nothing to stop", so the recovery still restarts the runtime. Needs a loader-boundary stop-request marker that survives the stop. Risk is highest in LIVE mode (an unintended restart of a live runtime). Found in P0-1 and documented as a limitation in `plans/tasks/ENGINE-02B-P0-1.md` §12.5; no code for it in P0-1. |
| B10 | Backtest pipeline discovery, performance/resource audit and implementation handoff | NEXT — READ-ONLY DISCOVERY | `plans/architecture/BACKTEST_PIPELINE_DISCOVERY_AND_HANDOFF.md` | Trace upload → dataset → job → worker → simulation → analytics/report → retrieval/cleanup. Record ownership, contracts, confirmed defects, unused/duplicated features and reproducible CPU/memory/storage baselines. No source changes, no task-file creation and no new active workstream. Findings inform STAGE-4/P7; P7 dependencies remain unchanged. |
| B11 / PROV-01 | Strategy, provider and backtest architecture planning baseline (Claude v2) | REVIEW ONLY — NOT SCHEDULED; NOT APPROVED | Review placeholder only; no executable task file until a workstream starts | Owen approved the complete Claude `Refined proposal v2.md` on 2026-11-22 as the planning baseline, including its architecture boundaries, corrections, dependencies, stage definitions and exclusions. This approval does not schedule PV/BT/SH stages or authorize implementation. Keep the two-workstream limit and rule 6. Keep D7, L4, L5, L9, the 5,000 default and the OANDA/`mt5_bridge` prohibition. Approvals recorded in `plans/decisions.md`; unresolved choices and unknowns remain explicit below. `PROV-01` remains a review placeholder, not an executable task. |
| B13 | Socket_X full implementation — authenticated integration and capability discovery slice (tracked as `B12` in `corex_socketx`) | IN PROGRESS | `plans/tasks/SOCKET-X-FULL-IMPLEMENTATION.md` | Shipped from `corex_socketx` (`socket-x/full-implementation`) into `C:\Users\SBUM\Desktop\corex` (`r2/runtime-correctness-and-security`) and reconciled with commit `7b08f15` (preserving `wsTicketService`, `accountingExecutionService`, `AbortController` job handling, and retired `mt5Bridge` removals). Read-only discovery is mounted at `/api/integrations` and `/api/capabilities`. `/socketx` is mounted for PAPER after owner approval; LIVE is denied in `ExecutionAuthority`. Post-ship verification (2026-12-12): gateway 7 suites / 106 tests PASS; root + engine lifecycle 9 suites / 39 tests PASS; accounting 3 suites / 39 tests PASS (2 real-DB suites skipped). No commit was made. Execution convergence (2026-12-12): `ExecutionAuthority` now rejects LIVE in code; `SocketXCommandExecutor` + `socketXExecutionService` compose `SocketXInbox` → `socketx.command` job → worker IPC → authority, and `index.js` registers the previously-missing parent handler. `test/socketXExecutionConvergence.test.js` 1 suite / 7 tests PASS; focused regression 7 suites / 26 tests PASS. Durable restart evidence (2026-12-12): `test/socketXJobDurability.postgres.test.js` proves restart-safe duplicate resolution, concurrent dedupe and stale-lock → `RECONCILIATION_REQUIRED` (no re-execution) against a disposable real PostgreSQL database: 1 suite / 3 tests PASS, skipped cleanly without `COREX_JOB_TEST_DATABASE_URL`; combined focused regression 8 suites / 33 tests PASS. Mount (2026-12-12, owner-approved): engine-owned `socketXTransport` routes `/socketx` from the single upgrade dispatcher, closes with `1011` when the chain is not started, and is closed on shutdown; `index.js` starts the execution chain before listening. Lifecycle + real-wire transport (including a full client command → inbox → worker handler → authority → FILL over a real WebSocket) + focused regression: 9 suites / 40 tests PASS; gateway 7 suites / 106 tests PASS. Remaining: real-credential PAPER observation and broker conformance; LIVE stays denied. |
| SX-01 | Socket_X session-aware identity and revocation | IN VERIFICATION — root 6 suites / 32 tests and gateway 3 suites / 87 tests PASS | `engine/services/socketXAuth.js` now uses `authGuard.validateTokenForWs()` to map CoreX `sub` to Socket_X `userId`, enforce persisted session revocation/current user status and fail closed on session-store outage. Both `socketXExecutionService` and `engine/core/engine.js::_wireSocketX()` use the canonical resolver; SocketXServer awaits async verifiers while preserving sync compatibility. Combined focused verification: 9 suites / 119 tests PASS. Real PostgreSQL-backed HELLO/session-row integration remains pending; no live command attempted. See `plans/tasks/SX-01-socketx-session-aware-auth.md` and KNOWN_ISSUES §§79–80. |
| DATA-01 | Historical candle endpoint through account-owned provider connections | IN VERIFICATION — 5 suites / 82 tests PASS (route 12, settingsController 32, connection/provider contracts 38) | `/api/data/candles` now requires accountId + connectionId and resolves purpose=data through ConnectionRuntimeResolver; validates account ownership, active connection, installed provider, timeframe/maxBars and OHLCV; creates/cleans an isolated ProviderPluginRegistry instance with timeout/abort and no-store. Current provider contract supports bounded outputsize only; startDate/endDate return DATE_RANGE_NOT_SUPPORTED. No global HistoricalCache is used. Repository search found no active HistoricalCache get/save/invalidate call sites; unused settingsController import removed; module retained pending retirement decision (Airtable decision rectH1cm9Vr7GFzYs). Real DB/provider smoke and Google AI Studio integration pending. See `plans/tasks/DATA-01-historical-candles-provider-route.md` and KNOWN_ISSUES §91. |
| CAP-01 | PAPER-only execution capability discovery and LIVE denial | IN VERIFICATION — 4 suites / 50 tests PASS | `engine/services/executionModeCapabilities.js` is the single source of truth: PAPER available/default; LIVE disabled with `LIVE_EXECUTION_DISABLED`. Account modes, run settings and run config expose PAPER only; mode/settings/reset writes reject LIVE with 409. Legacy `run.allowedModes` has no active runtime consumer, is validated for backward compatibility and stripped on settings writes (Airtable decision `recKjzJy7RBUSNP1l`). Google AI Studio handoff section 17 updated. No engine restart, deployment or LIVE activation. See `plans/tasks/CAP-01-paper-only-execution-capabilities.md` and KNOWN_ISSUES §92. |
| MIG-01 | Atomic migration runner and explicit migration discovery | IN VERIFICATION — 1 suite / 9 tests PASS; disposable-PostgreSQL rollback/concurrency pending | `db/migrationSql.js` tokenizes SQL, removes only top-level transaction controls, rejects known non-transactional statements and excludes manual `*_verify.sql` files. `applyMigrations()` takes a transaction-scoped advisory lock before checking the ledger, then executes normalized SQL and inserts the version row in the same transaction. Offline normalization: 46 migration files / 244 statements; `029_verify.sql` excluded. No DB connected and no migrations run. Do not apply 042/043 until disposable PostgreSQL rollback and concurrent-runner tests pass. See `plans/tasks/MIG-01-atomic-migration-runner.md` and KNOWN_ISSUES §66. |
| VAULT-01 | SecretsVault fail-closed encryption and strict key validation | IN VERIFICATION — corex-auth 2 suites / 35 tests and productionConfig 1 suite / 6 tests PASS | `SecretsVault.encryptString()` now throws when the current key is missing/invalid instead of returning plaintext. Strict hex/canonical base64 parsing; current and previous rotation keys validated. `config/production.js` calls `validateKeyConfig()` before DB migration/bootstrap. Existing stored plaintext credential rows are not automatically re-encrypted. Legacy `COREX_MASTER_KEY` alias remains deprecated pending an explicit retirement decision. See `plans/tasks/VAULT-01-secrets-vault-fail-closed.md` and KNOWN_ISSUES §81. |
| AUTH-03 | Strong independent production authentication secrets | IN VERIFICATION — 6 suites / 127 tests PASS; production deployment activation pending | `AuthService` resolves default JWT signing/verification only from `JWT_SECRET`; no ADMIN_SECRET/public fallback. `config/production.js` is called by `index.js` before DB migration/bootstrap and requires JWT_SECRET, ADMIN_SECRET, COREX_SECRETS_KEY and AUTH_KEY_PEPPER. It rejects auth secrets under 32 UTF-8 bytes, fewer than 12 unique characters, edge whitespace and pairwise reuse. JWT verifier validates HS256/JWT header and uses constant-time signature comparison. Tests: corex-auth 2 suites / 35, productionConfig 1 suite / 6, gateway SocketX compatibility 3 suites / 86 — total 6 suites / 127 PASS. The intentional 30-day TTL remains unchanged. See `plans/tasks/AUTH-03-production-auth-secrets.md` and KNOWN_ISSUES §90. No secret rotation or process restart. |
| AUTH-02 | One-time atomic first-admin bootstrap | IN VERIFICATION — 30 focused auth tests PASS; disposable-DB concurrency check pending | `POST /api/auth/bootstrap` now uses constant-time key comparison, requires a 12-character admin password and delegates to `PgStore.createFirstAdmin()`. Repository takes a transaction-scoped advisory lock, checks for an existing administrator and inserts user + quota in one transaction; later attempts return 409 `BOOTSTRAP_CLOSED`. 6 suites / 30 tests PASS. See `plans/tasks/AUTH-02-one-time-admin-bootstrap.md` and KNOWN_ISSUES §89. AUTH-03 now enforces a separate production ADMIN_SECRET and JWT_SECRET policy; secret provisioning/rotation and production activation remain pending. Migration default-admin seed remains separate CX-AUD-22 work. |
| AUTH-01 | Fail-closed session enforcement and token lifecycle | IN VERIFICATION — 23 focused tests PASS; disposable-DB integration pending | AUTH-01 now requires a persisted session before issuing tokens, validates session ownership/revocation/current user status for HTTP `/me` and shared auth validation, fails closed on session-store outage, and reports sign-out revocation failure. `engine/test/authGuardSession.test.js` + `authControllerSession.test.js` + existing WebSocket ticket/upgrade tests: 5 suites / 23 tests PASS. See `plans/tasks/AUTH-01-session-enforcement.md` and KNOWN_ISSUES §88. AUTH-02 now separately addresses first-admin bootstrap; AUTH-03 removes JWT signing-secret fallbacks and adds production secret policy. Still open: migration-seeded default admin, shared legacy password and auth rate limiting. Socket_X principal mapping/session revocation are tracked separately in SX-01. |
| SEC-01 | Strategy execution isolation and execution-authority containment | IN PROGRESS — broker-capability containment started; OS sandbox integration pending | CX-AUD-28: user strategy source still runs through vm.compileFunction() in the engine process; the computed-constructor escape obtains process built-ins, so AST scanning and the injected-require resolver are not a sandbox. CX-AUD-38: RuntimeLifecycle and backtest previously passed the live broker into strategy instances, allowing direct driver submission outside ExecutionAuthority. The current working tree now passes only immutable account/position snapshots and focused direct-containment tests pass 9/9; additional checks pass 7 runtime-injection tests and 149 contract-conformance tests. Residual: process-global escape remains. Next: implement an OS-level gVisor/Kata OCI sandbox with strict versioned IPC, no secrets/DB/network/host filesystem, resource limits and parent-owned RuntimeRegistry/ExecutionAuthority. No ordinary fork or worker thread fallback. See plans/tasks/SEC-01-strategy-execution-isolation.md. |
| SEC-02 | Strategy module-resolution and AST-scanner bypasses | DONE — B3 merged 2026-11-21 | B3 replaces the injected CommonJS `require` channel with an exact resolver and scanner checks. The merge does not provide process isolation; process-global execution escapes remain SEC-01. Evidence and acceptance tests are in `plans/tasks/B3-sandbox-module-resolution.md`. |
| SEC-03 | Strategy worker bypasses AST security validation | RESOLVED IN SOURCE — worker remains dormant | `engine/workers/strategyWorker.js::LOAD_STRATEGY` now calls `validateStrategyCode()` before compile, and `workerPool.isEnabled()` returns false unless explicitly enabled. E1 confirms no production load/execute caller: `strategyRuntime.stop()` is shutdown-only and the `strategy.__remote` warmup branch is unreachable because no production code assigns `__remote`. The worker is still a single shared child process, has a separate private strategy map, and is NOT a security sandbox; do not enable it until SEC-01 isolation and the dual-registry boundary are resolved. |

### P0 findings from `plans/Audit/BASELINE.md` (backlog, unfixed)

| ID | Finding | Evidence |
|---|---|---|
| F-1 | `MarketFeed` dispatch timeout does not cancel the losing call, so bars can overlap (a slow tick is accounted as a strategy crash). | `plans/Audit/BASELINE.md` B3/B4; `MarketFeed._feedRuntime` |
| F-2 | Warmup sets `strategy._warmedUp = true` even when a bar threw and the loop `break`-ed, and when the strategy has neither `onBar` nor `onTick`. | `plans/Audit/BASELINE.md` C4; `engine/core/engine.js:542-565` |
| F-3 | `_saveToDatabase` throws `BACKTEST_DB_REQUIRED` when no DB is configured **after** the report file has been written, so `run()` rejects even though a report exists. | `plans/Audit/BASELINE.md` A5; `engine/backtestManager.js`, `engine/routes/backtestController.js` |

### Found untracked, undecided

| Item | Disposition |
|---|---|
| `plans/architecture/QUALITY_BASELINE.md` | Found untracked in the Stage 1 worktree (P0-06 output). **Not added** by the consolidation PR; needs Owen's decision on whether P0-06 is still wanted. |

## 7. How to update this file

1. **Claim a row** — set status `IN PROGRESS`, record branch and PR, and create the task file under
   `plans/tasks/` if it does not exist. Update `plans/STATUS.md` only if it is still the dashboard of record.
2. **Before implementation** — confirm the row's dependencies are `DONE` or merged, and that no more
   than two workstreams are open (rule 3). If a dependency is missing, stop.
3. **During** — record evidence (commands, results, limitations) in the task file, not in this table.
4. **Completion** — a task is complete only with acceptance evidence and review. Set status `DONE`,
   record the merge SHA, and check that the PR that completes the workstream updated this row in the
   same PR (rule 4).
5. **Blocked** — use `BLOCKED`, name the blocker in Notes, and add an entry to `plans/KNOWN_ISSUES.md`.
6. **New idea** — it goes to Backlog or an open decision (D-series) first. It does not enter the
   sequence until Owen approves it and this table says so.
7. **Status vocabulary** — `DONE`, `IN PROGRESS`, `NEXT`, `LATER`, `BLOCKED`, `UNCONFIRMED` only.
8. **Supersession** — when a document is superseded, move it to `plans/archive/` with the header
   `ARCHIVED <date> — superseded by <path>. Content below is unchanged.` and update this file's
   references. Never edit the archived body.