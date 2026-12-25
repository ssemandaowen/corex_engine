# CoreX — Active Roadmap

> Single active roadmap. Last updated: 2026-12-25
> Owner: Owen Ssemanda (Apex Trait Ltd.) — approval authority
> Scope: phase order, task IDs, dependencies, status, approval gates
> Status dashboard of record: this file. `plans/STATUS.md` is superseded (banner only, history).
> Historical roadmap: `plans/COREX_DEVELOPMENT_PLAN.md` (banner only; do not update).
> Workflow rules: `plans/AGENT_WORKFLOW.md`. Decisions: `plans/decisions.md`. Issues: `plans/KNOWN_ISSUES.md`.

Delegated authority — 2026-12-24: Owen Ssemanda delegates review, approval and merge authority to ChatGPT for work already staged in this roadmap. This supersedes the Owen-only approval restriction for those staged items. Scope growth, protected-boundary changes, destructive database operations, D4 deletion and LIVE execution remain prohibited unless separately authorized.

This roadmap is the repository source of truth. It was originally consolidated from the `origin/main` snapshot at `1f39d1fd87cba7d2b569c4120ddf16400b11878a` (2026-11-21); subsequent merged work and active PRs are reconciled in the rows below.

---

## 1. Rules

1. **The repository is the only source of truth.** Chat advice (any agent, any reviewer) counts only
   after it has been written into a task file under `plans/tasks/` or into a row of this roadmap.
2. **Delegated review authority.** On 2026-12-24 Owen delegated review, approval and merge authority to ChatGPT for work already staged in this roadmap. This replaces the Owen-only approval rule for those items. Record decisions and evidence in the roadmap/task files. Any scope expansion or protected-boundary change remains outside this delegation.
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

> L8–L10 are taken from `AGENTS.md` and the merged Stage 2 work; they are recorded here, not new decisions.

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
| L10 | Broker modes are exactly `Backtest` / `Paper` / `Live`, through `BrokerContract` → `BaseBroker` → `RuntimeBrokerFactory`. |
| L11 | Connector plugins are installed/versioned at server scope by an administrator; users create configured connections. Migration 042 is transitional until ledger/readers/writers/backfill/rollback are verified. |
| L12 | Connector integration is capability-based: `MarketData`, `OrderExecution`, `AccountReader`, `DealHistory`; data and execution connections are selected independently and pinned. |
| L13 | Financial authority: CoreX Accounting for PAPER/BACKTEST; broker custody balance and broker-reported margin for LIVE, with CoreX maintaining an auditable shadow ledger and reconciliation breaks. |
| L14 | `packages/corex-accounting/src/settlement.js` is the sole settlement domain implementation, subject to a leveraged semantic rewrite; adapter posting duplication is retired after mapping. |
| L15 | Durable accounting inbox is the immutable financial-event record; a worker is only an executor. PAPER ordering is deterministic; LIVE requires late-arrival-safe broker cursor/event ordering before execution. |
| L16 | Connectors are trusted server-installed code with scoped access; strategies are untrusted and require restricted process/container isolation. gVisor is optional hardening. |
| L17 | PAPER end-to-end is the first accounting proof, including funding, restart, admin visibility, boot-owner logs, schema-driven settings and WebSocket diagnostics. |

## 3. Planned sequence (dependency order)

| Order | ID | Title | Status | Depends on | Branch / PR | Task file | Notes |
|---|---|---|---|---|---|---|---|
| 1 | STAGE-1 | Dataset upload multipart fix with a genuine regression test | DONE — PR #87 MERGED | — | `fix/stage1-multipart-repair-20261220` / PR #87 | `plans/tasks/STAGE-1-dataset-upload-multipart.md` | Squash-merged 2026-12-21 as `8386a433a0a810070b23ee033b4d1f3a4a36c3cf`. Clean CI run `50752734647` on head `cc6f260` passed both clean dependency installs and 69 suites / 774 tests; merged-main run `50876978102` also passed. Real-client XHR regression covers FormData and ordinary JSON. Temporary Jest `--forceExit` remains; open-handle cleanup is separate in `plans/KNOWN_ISSUES.md` §12. Kilo review did not run (insufficient credits); Graphify was paused; a technical comment was recorded but not an independent human approval. PR #79 was superseded. |
| 2 | ROADMAP | Consolidate plans into this single roadmap | DONE | — | PR #64 | — | Merged as `20bad625434dcbefcd7bea2a5d389ff887159d82`; this document is the active roadmap. |
| 3 | E1 | `engine.js` caller inventory and ownership mapping — **INVENTORY ONLY** | DONE | ROADMAP reviewed | `docs/engine-e1-final-report` | `plans/tasks/ENGINE-02B-E1.md` | **Complete — report: `plans/Audit/ENGINE-02B_E1_engine_inventory.md`** (all seven questions answered, 26 CONFIRMED / 4 INFERRED / 3 UNKNOWN, eight prior findings re-verified). It does NOT repoint any caller; repointing happens inside E2–E4 (and E5), each PR moving only its own methods and separately approved. Implementation handoff is **proposed work, not approved**: four P0 correctness defects (recovery result check, recovery identity space, `stop()` leaves runtimes/timers/listeners, listener leak per restart), three P1 extractions that map to E2/E3/E4, and one P1 blocked on a product decision (warmup cache revive-vs-delete). |
| 4 | P1 | Instance-safety guard (`assertSafeInstance` in `corex-strategy-engine`) | DONE | STAGE-1 PR opened (#79; later superseded) | `fix/strategy-instance-safety-guard` / PR #80 (MERGED) | `plans/tasks/P1-instance-safety-guard.md` | Accepted by Owen and squash-merged 2026-11-20 as `a2c1fc7e5087d2a9d67eda4d70f597fd08fbcf4c`. Verification: package 12 suites / 125 tests; root compiler + loader/recovery 2 suites / 17 tests. Post-construction integrity guard only, not a sandbox. |
| 5 | B3 | Strategy module-resolution boundary + exact strategy-module allow-list | DONE | P1 (DONE, PR #80); Stage 2 (DONE, PR #63) | `fix/security-corex-strategy-engine` / PR #57 (MERGED 2026-11-21) | Merged into `main` as `1f39d1fd87cba7d2b569c4120ddf16400b11878a`. Full repository verification at merge: 67 suites / 766 tests passed. B3 restricts the injected CommonJS `require` channel only; SEC-01 execution isolation remains separate. |
| 6 | P2 | Retire `StrategyContract`; move `getStateSnapshot`, `__corexApi`, symbol normalization into the `Strategy` base class | DONE | P1 DONE; B3 DONE (PR #57) | `fix/p2-strategy-contract-retirement` / PR #82 (MERGED) | `plans/tasks/P2-strategy-contract-retirement.md` | Merged 2026-11-22 as `f71fdfcfd7f2241c1d7ac337caff7916e7523c9b`. Verification at merge: 68 suites / 773 tests passed; Jest required `--forceExit` for outstanding handles. |
| 7a | E2 | `StrategySupervisor` extraction | LATER | E1 approved | task file created when the workstream starts | task file created when the workstream starts | Fixes the `STATE_CHANGED` listener leak and recovery timers that survive `stop()`. |
| 7b | E3 | Banner + wiring extraction | LATER | E1 approved | task file created when the workstream starts | task file created when the workstream starts | Wiring stays at construction time. |
| 7c | E4 | Telemetry extraction | LATER | E1 approved | task file created when the workstream starts | task file created when the workstream starts | E2/E3/E4 are parallel-safe with P-phases subject to rule 3. |
| 8 | P3 | Authoring surface: template into the package, scripts and class-name validation | DONE — PR #88 MERGED | P2 (DONE, PR #82 MERGED) | `fix/p3-strategy-authoring-surface-20261220` / PR #88 | `plans/tasks/P3-strategy-authoring-surface.md` | Squash-merged 2026-12-21 as `fb1c2ede87f7878ab88c20ab3dbb002d71aaccde`. Branch includes PR #87 merge `8386a433a0a810070b23ee033b4d1f3a4a36c3cf`. Clean CI run `50877279746` on updated head passed 71 suites / 795 tests; post-merge main run `50877588858` passed the same. P3 implementation is complete. D4 `::demo` + orphan-runtime inspection/deletion remains a separate explicit-approval gate; no database rows were read or changed. |
| 9 | P4 | Repatriate `utils/strategy` | LATER | P2 DONE | task file created when the workstream starts | task file created when the workstream starts | Diff duplicate pairs first; owner question is D5 (open). |
| 10 | P5 | Delete legacy (`BaseStrategy`, legacy `utils/strategy`, security allowance) | LATER | P3, P4 | task file created when the workstream starts | task file created when the workstream starts | The `IncrementalIndicators` test MIGRATES to the package; it is not deleted. |
| 11 | E5 | Warmup consolidation into one owner (`engine.warmupStrategy` vs `RuntimeLifecycle._warmup`) | LATER | P5, D3, D9 | task file created when the workstream starts | task file created when the workstream starts | D9 decides the single owner. |
| 12 | P6 | Risk single-source + dead pipeline removal | LATER | P5 | task file created when the workstream starts | task file created when the workstream starts | D1, D6. A latency benchmark is required as evidence. |
| 13 | STAGE-3 | Stage 3 — WebSocket stage | UNCONFIRMED | Owen confirmation of status | — | task file created when the workstream starts | Status is not confirmed in any repository record. Owen to confirm before this row is scheduled. |
| 14 | STAGE-4 | Stage 4 — Dataset resource model | UNCONFIRMED | Owen confirmation of status | — | task file created when the workstream starts | Blocks the data-acquisition part of the `backtestManager` split (P7). |
| 15 | P7 | Recomposition: `backtestManager` responsibilities and `StrategyLoader` facade collapse into `engine/strategyLoader.js` | LATER | P5, P6, STAGE-4 | task file created when the workstream starts | task file created when the workstream starts | ENGINE-03 implementation half; derived from the E1 register (L7). Backtest-domain extraction is now tracked separately under BT-1/BT-2; re-scope P7 before it starts to prevent a duplicate `backtestManager` split. P7 retains its P5/P6/STAGE-4 dependencies. |
| 16 | P8 | Boundary enforcement (`madge` / `dependency-cruiser` rules) | LATER | P5, P6 | task file created when the workstream starts | task file created when the workstream starts | Rule set derived from P7's register. |
| 17 | ENGINE-02B-P0-1 | Recovery correctness: exact runtime target, `result.ok` check, attempt counter across recovery's own `STOPPED` | DONE | E1 (DONE, `467e79c`) | `fix/engine-recovery-correctness` / PR #66 MERGED | `plans/tasks/ENGINE-02B-P0-1.md` | Merged as `da7dfd63f1c94c2d7657945ef91635f8808b9639`. Fixes exact runtime targeting, `result.ok` handling, bounded retries and attempt-counter preservation. The loader-boundary stop-during-own-stop race remains separately tracked as B9. |
| 18 | PAPER-01 | PAPER leveraged-accounting vertical slice | IN REVIEW — backend implementation and real-DB verification complete; 102 suites / 1,090 tests pass (Vite-dependent multipart test excluded); PR creation/merge in progress | Architecture D1–D7 and gap analysis G1–G12 recorded; verified backup, migration 046, restart and tenant-isolation evidence | `paper01/leveraged-accounting-20261224` (based on main after PR #94) | `plans/tasks/PAPER-01.md` | Backend scope implemented in the isolated worktree. Evidence: `plans/Audit/PAPER-01-implementation-2026-12-25.md`. Backup `corex_engine-pre-PAPER01-046-resume-20261225.dump` verified with `pg_restore --list`; migration 046 applied transactionally; only task-labelled integration account/user were changed, then archived/deactivated; immutable ledger history retained. Full Jest verification is running with the unrelated Vite-dependent multipart test excluded. Google AI Studio UI handoff remains separate; LIVE disabled. |
| 19 | P0-03 | Frontend architecture, performance and behavior audit — inventory only | LATER | Current frontend baseline verified | task file created when the workstream starts | `plans/tasks/P0-03-frontend-architecture.md` | Existing READY audit specification. Not an active workstream yet; starts only when one of the two current workstreams closes. Must map data/state/API/WS ownership, inactive-view work, polling, render pressure, bundle loading, charts, UI states and measured resource baselines. No implementation in the audit. |
| BT-0c | Golden-run harness and deterministic reference runs | DONE | BT-0a and BT-0b (reported complete) | `bt0c/github-actions-golden-run` / PR #85 MERGED | `plans/tasks/BT-0c-golden-run-harness.md` | Squash-merged 2026-12-24 as `c053a8f2f795ba9539863ccc3467bb222d52b947`. Dedicated golden workflow 1 suite / 1 test passed; full repository Jest 72 suites / 796 tests passed. Local Windows and hosted Ubuntu normalized-output hashes match. No production source or DB changes. |
| BT-0R | BT-0 evidence review and baseline reconciliation | DONE — reconstructed evidence reconciled | BT-0a, BT-0b, BT-0c | `bt0r/reconstructed-evidence-20261224` / PR #94 | `plans/tasks/BT-0R-evidence-review.md` | Original BT-0a/BT-0b reports were not found in the one authorized search. Reconstructed each once from current main and real CoreX DB: `plans/Audit/BT-0a-reconstructed-2026-12-24.md` (39 findings) and `plans/Audit/BT-0b-reconstructed-2026-12-24.md` (170 jobs: 76 succeeded, 93 failed, 1 cancelled; zero stuck jobs). Real DB backup verified before SELECT-only triage. No code, tests, migrations or DB rows changed. Profit-factor contract frozen; current mismatch documented. |
| BT-1 | `corex-backtest` package contracts and skeleton | READY — after PAPER-01 | BT-0R DONE + delegated review approval | task file created when the workstream starts | task file created when the workstream starts | BT-0R is complete; BT-1 is unblocked. PAPER-01 is the earlier roadmap workstream and is resumed first. BT-1 scope remains public API, injected ports, dependency direction and package-level tests only. BT-2 through BT-5 retain their dependencies. |
| BT-2 | `corex-backtest` domain implementation | LATER | BT-1 | task file created when the workstream starts | task file created when the workstream starts | Implement BarSource, SimulationRunner and analytics behind approved contracts; preserve financial semantics unless separately approved; deterministic parity tests required. |
| BT-3 | Engine adapters and backtest cutover | LATER | BT-2, STAGE-4 dataset contract, Owen approval | task file created when the workstream starts | task file created when the workstream starts | Engine retains routes/controllers, authentication, PostgreSQL repositories, uploads/dataset lifecycle, durable jobs/workers, storage and API orchestration. Cut over only after parity and rollback evidence. |
| BT-4 | Confirmed correctness/reliability fixes | LATER | BT-0R, BT-2 | task file created when the workstream starts | task file created when the workstream starts | Fix only findings still confirmed against the implementation baseline; add focused regressions. Log deferred/failed items in KNOWN_ISSUES rather than blocking unrelated work. |
| BT-5 | Frontend contract integration | LATER | BT-3 API contract frozen | task file created when the workstream starts | task file created when the workstream starts | Frontend changes remain separate from package internals; align progress, terminal states, report fields and artifact access with the frozen API contract. |
| PT-1 | Forex netting and P&L/equity prototype | DONE — PR #91 | Owen-approved PT scope (2026-12-22); delegated review/acceptance (2026-12-24) | `prototype/pt-1-forex-netting-20261222` / PR #91 | `plans/tasks/PT-1-forex-netting-prototype.md` | Accepted under delegated review after code inspection and focused verification: 1 suite / 12 tests passed; `node --check` passed. Pure reference prototype only; no production broker/accounting wiring, schema change or frontend change. Does not displace PAPER-01. |

### 3A. Owner-approved connector, accounting and PAPER architecture — 2026-12-20

Decision record: `plans/architecture/CONNECTOR_ACCOUNTING_PAPER_DECISIONS_2026-12-20.md`.  
Evidence gap analysis: `plans/Audit/CONNECTOR_ACCOUNTING_PAPER_GAP_ANALYSIS_2026-12-20.md` (G1–G12).

The owner-approved direction is recorded in L11–L17 above. PAPER-01 is the first end-to-end accounting proof. Its acceptance plan is `plans/tasks/PAPER-01.md`. It must use the real CoreX database for persistence/restart verification, with a readable backup before any query and test-labelled users/accounts. LIVE remains disabled. Migration 042 is transitional; do not drop or rewrite it without separate evidence and approval.

### Completed workstreams (for traceability)

| ID | Title | Status | Merged | PR | Notes |
|---|---|---|---|---|---|
| ROADMAP | Consolidate plans into this single roadmap | DONE | `20bad625434dcbefcd7bea2a5d389ff887159d82` | PR #64 | Active roadmap and planning consolidation merged 2026-11-14. |
| ENGINE-01 P0 | Baseline persistence fix + characterization tests | DONE | `8dd6048` | PR #62 | 59 suites / 626 tests baseline. |
| ENGINE-01 S2 | Atomic runtime ownership | DONE | `e2f8f271a954dc2c426d5f43f059cdd6502f04c2` | PR #63 | 60 suites / 661 tests. Record: `plans/Audit/ENGINE-01_STAGE_2_RUNTIME_OWNERSHIP.md`. |
| P3-04 | Broker folder ownership cleanup | DONE | `36316b1` | PR #61 | Also on the Stage 1 branch as `7401e35` (same content, different SHA). |
| P1 | Strategy instance-safety guard | DONE | `a2c1fc7e5087d2a9d67eda4d70f597fd08fbcf4c` | PR #80 | Accepted by Owen 2026-11-20; 12 package suites / 125 tests and 2 root compiler/loader suites / 17 tests passed. Task: `plans/tasks/P1-instance-safety-guard.md`. |
| B3 | Strategy module-resolution boundary + exact strategy-module allow-list | DONE | `1f39d1fd87cba7d2b569c4120ddf16400b11878a` | PR #57 | Merged 2026-11-21; full repository verification 67 suites / 766 tests. Task: `plans/tasks/B3-sandbox-module-resolution.md`. |
| P2 | Retire `StrategyContract` from canonical Strategy path | DONE | `f71fdfcfd7f2241c1d7ac337caff7916e7523c9b` | PR #82 | Merged 2026-11-22; 68 suites / 773 tests passed. Task: `plans/tasks/P2-strategy-contract-retirement.md`. |
| ENGINE-02B-P0-1 | Recovery correctness: exact runtime target and bounded retry semantics | DONE | `da7dfd63f1c94c2d7657945ef91635f8808b9639` | PR #66 | Merged; task: `plans/tasks/ENGINE-02B-P0-1.md`. The stop-during-own-stop race remains tracked separately as B9. |
| STAGE-1 | Dataset upload multipart transport fix | DONE | `8386a433a0a810070b23ee033b4d1f3a4a36c3cf` | PR #87 | Merged 2026-12-21; clean CI 69 suites / 774 tests. Follow-up: Jest open async handles, tracked in KNOWN_ISSUES §12. |
| P3 | Strategy authoring surface | DONE | `fb1c2ede87f7878ab88c20ab3dbb002d71aaccde` | PR #88 | Merged 2026-12-21; updated-base CI 71 suites / 795 tests. D4 `::demo` cleanup remains separately blocked and untouched. |
| ENGINE-01A | Legacy strategy path removal — read-only impact report | DONE | pending this PR | — | `plans/Audit/ENGINE-01A_legacy_strategy_removal_report.md`; decision support only, nothing implemented. |

## 4. Workstreams (parallel view)

### ENGINE-02A — strategy package hardening

| ID | Title | Status | Depends on |
|---|---|---|---|
| P1 | Instance-safety guard | DONE | STAGE-1 PR #79 opened; merged PR #80 |
| P2 | Retire `StrategyContract`, move state/API/symbol normalization | DONE — merged PR #82 (`f71fdfc`) | P1 DONE, B3 DONE (PR #57) |
| P3 | Authoring surface (template, scripts, class-name validation) | DONE — merged PR #88 (`fb1c2ede`) | P2 DONE |
| P4 | Repatriate `utils/strategy` | LATER | P2 DONE |
| P5 | Delete legacy strategy path | LATER | P3, P4 |
| P6 | Risk single-source + dead pipeline removal | LATER | P5 |

### ENGINE-02B — engine coordination cleanup

| ID | Title | Status | Depends on |
|---|---|---|---|
| E1 | `engine.js` caller inventory — **DONE**, report `plans/Audit/ENGINE-02B_E1_engine_inventory.md`; handoff proposed (4 P0 defects, E2/E3/E4, warmup decision) | DONE | ROADMAP |
| P0-1 | Recovery correctness: exact runtime target and bounded retry semantics | DONE — merged PR #66 (`da7dfd6`) | E1 |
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

## 5. Open decisions (all OPEN; "rec" is a proposal, not an approval)

| ID | Question | Recommendation (not approved) | Blocks |
|---|---|---|---|
| D1 | Delete `runPipeline`? | Delete after a reference check. | P6 |
| D2 | `symbols` as `string[]` only? | Yes. | P2 |
| D3 | `generateSignal` alias / dormant `strategyWorker` | If the worker migration is small, migrate it to `onMarketData`; else keep a time-bounded alias. | E5 |
| D4 | `::demo` runtime row | Delete, with Owen's explicit approval (needs before/after counts). | Separate D4 cleanup only; P3 implementation is DONE |
| D5 | Owner of `Position` / `StrategyPositionManager` | Keep open; inspect `Strategy.js` and broker usage first. | P4 |
| D6 | Backtest risk parity | Shared risk-decision function with mode-specific context; separate task. | P6 |
| D7 | Backtest simulation package | **ACCEPTED 2026-11-23 — reverse prior deferral:** schedule and build `packages/corex-backtest` after BT-0 baseline review and delegated approval under the 2026-12-24 authority. STAGE-4 remains a gate for engine dataset integration/cutover, not for package-domain development. | BT-0 / BT-1 / BT-2 |
| D8 | Owner of the strategy template | The strategy package. | P3 |
| D9 | Single warmup owner | Decide in E5. | E5 |

## 6. Backlog (side PRs, not phase work)

| ID | Title | Status | Notes |
|---|---|---|---|
| B1 | Backtest report filename safety | NEXT (work exists uncommitted) | Shared `safeFilename` helper used by the writer **and** the `backtestController` readers in the same change; reconcile with the P0 `_saveToFile` already on `main`; split the `_computeAnalytics` additions out. Present only in the Stage 1 dirty tree (`engine/backtestManager.js`, `engine/routes/backtestController.js`, `engine/services/userScope.js`); `safeFilename` does not exist on `main`. |
| B2 | `jobWorker.isNonRetryableError` | NEXT (work exists uncommitted) | Present only in the dirty tree (`engine/workers/jobWorker.js`, `test/job-worker-non-retryable.test.js`); not on `main`. |
| B3 | Strategy module-resolution boundary + exact allow-list | IN PROGRESS | See `plans/tasks/B3-sandbox-module-resolution.md`. PR #56 closed as noisy duplicate; PR #57 is the single active B3 integration PR. Current compiler/scanner bypasses are reproduced and recorded in the task file. |
| B4 | Runtime status flags (`marketDataAvailable` / `warmedUp` / `coldStart`) + stale reconciliation on restore | NEXT (work exists uncommitted) | Re-implement on Stage 2 code using the backup patch as the spec: `engine/core/runtime/RuntimeLifecycle.js`, `engine/core/runtime/RuntimeRegistry.js`, `engine/strategyLoader.js`. The dirty-tree versions are against pre-Stage-2 files and will not apply. |
| B5 | Ignore `repomix.xml` (2 copies) and `data/uploads/**` | NEXT | `main`'s `.gitignore` has only `repomix-output.xml`. Untracked artefacts: `repomix.xml`, `engine/core/repomix.xml`, `data/uploads/**`. |
| B9 | Stop-during-own-stop race in engine recovery (`B6`-`B8` unallocated) | IN PROGRESS — `fix/recovery-stop-request-marker` | A stop request for a strategy that lands while `_attemptRecovery` is awaiting `loader.stopStrategy()` — with the runtime already removed and no ledger record left — is indistinguishable from "nothing to stop", so the recovery still restarts the runtime. Needs a loader-boundary stop-request marker that survives the stop. Risk is highest in LIVE mode (an unintended restart of a live runtime). Found in P0-1 and documented as a limitation in `plans/tasks/ENGINE-02B-P0-1.md` §12.5; no code for it in P0-1. |
| B10 | Backtest pipeline discovery, performance/resource audit and implementation handoff | IN PROGRESS — READ-ONLY BASELINE | `plans/architecture/BACKTEST_PIPELINE_DISCOVERY_AND_HANDOFF.md` | Source scan is documented. Owen reports BT-0a ownership map and BT-0b failed-job triage complete; their evidence still needs review. BT-0c golden-run harness is the remaining baseline lane. No package implementation in B10. Findings feed the new BT sequence; STAGE-4 remains required for engine dataset integration/cutover. |
| SEC-01 | Strategy execution isolation and shared-intrinsic protection | NEEDS TRIAGE — NOT SCHEDULED | Strategy source runs through `vm.compileFunction()` in the engine process's current global context. P1 protects its own inspection intrinsics and B3 restricts the injected CommonJS `require` channel, but neither isolates execution. Reproduced on Node v22.20.0: `Object["con" + "structor"]("return process.getBuiltinModule('fs')")()` passes the scanner and obtains `fs`, bypassing the resolver without using `require`. Requires a separate threat model and reviewed execution-isolation design; do not treat P1 or B3 as a sandbox. |
| SEC-02 | Strategy module-resolution and AST-scanner bypasses | IN PROGRESS — B3 | Before B3, `Module._compile` exposed Node's normal `require`; reproduced aliased `require('fs')`, dynamic `import('node:fs')`, `require.resolve('fs')`, relative traversal to root `package.json`, module-alias package subpath loading, and the substring-based BaseStrategy exception. B3 replaces the injected CommonJS `require` channel with an exact resolver and scanner checks. Process-global execution escapes remain SEC-01; evidence and acceptance tests are in `plans/tasks/B3-sandbox-module-resolution.md`. |
| SEC-03 | Strategy worker bypasses AST security validation | NEEDS TRIAGE — NOT SCHEDULED | `engine/workers/strategyWorker.js` calls `StrategyCompiler.compile()` directly in `LOAD_STRATEGY` without `validateStrategyCode()`. `workerPool.isEnabled()` defaults to enabled in production unless explicitly overridden, and `engine/modules/strategyRuntime/index.js` routes `LOAD_STRATEGY` through it. This skips AST checks outside module resolution; B3's runtime resolver does not cover those rules. Separate task required; evidence in `plans/KNOWN_ISSUES.md` §11. |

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