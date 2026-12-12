# CoreX Full-Stack Execution Tracker

**Owner:** Owen Ssemanda  
**Execution support:** ChatGPT / local CoreX MCP  
**Repository:** `C:\Users\SBUM\Desktop\corex`  
**Tracking status:** ACTIVE — rolling execution register  
**Last updated:** 2026-11-29  
**Baseline commit:** `de33ad847fb9f6e3e694d57c983f48db795925e3`  
**Branch at checkpoint:** `engine/s0-safety-net`

> This is the owner-facing execution tracker for the remaining full-stack CoreX build. It coordinates work and records evidence; it does not override `plans/ROADMAP.md`, locked decisions, approval gates, or task-specific contracts. Update this file as work progresses. Preserve all pre-existing dirty files. Never mark a task DONE without implementation evidence and tests.

---

## 1. Product finish line

CoreX is ready for controlled operation when a user can:

1. Create and manage isolated user-owned trading accounts.
2. Attach multiple independent data and execution connections to accounts.
3. Select exact connections for each runtime or backtest, with immutable settings-version identity.
4. Run multiple strategies concurrently without market-data or account cross-contamination.
5. Operate PAPER safely through one execution authority; keep LIVE disabled until real broker conformance and security gates pass.
6. Backtest strategies against controlled datasets and receive deterministic, persisted reports.
7. Inspect truthful runtime, provider, account, execution and backtest health in the replacement console.
8. Restart the engine and recover eligible runtimes without changing account, provider or configuration identity.
9. Reconcile financial state from durable accounting records rather than fabricated or mutable UI values.
10. Operate with authenticated user isolation, auditability, failure recovery and reproducible tests.

The goal is a complete **full-stack trading platform**, not simply a passing unit-test suite or a finished UI.

## 2. Milestone baseline

### Committed checkpoint — 2026-11-28

Commit: `de33ad8 feat(market-data): add provider plugins and runtime isolation`

Committed scope (48 files):
- Provider evidence ledger and capability schema.
- Evidence-gated provider plugin contract and registry.
- Initial Twelve Data, Yahoo Finance, File and OANDA plugin adapters.
- Runtime-scoped data connection selection and settings-version pinning in memory.
- Source-aware MarketFeed routing and provider cleanup.
- Runtime/resolver/route tests and known-issues documentation.

Verification carried forward from implementation:
- Market-data package: 14 suites / 209 tests passed.
- Focused runtime/provider/route/resolver tests: 5 suites / 18 tests passed.
- Broader engine suite was not fully green: 119/122 suites (620/623 tests); failures were recorded in the handoff.
- Recovery harness still had six fixture/assertion failures; do not claim full engine verification.

The commit is local only. It has not been pushed. The remaining working tree contains unrelated user changes and must be preserved.

## 3. Execution rules

- Work in small, testable vertical slices. Do not start another broad audit when an implementation slice is clear.
- Before editing, inspect the exact current files and their hashes. Use scoped edits.
- Preserve all unrelated modified and untracked files. No reset, clean, stash, broad formatting or blanket commits.
- Keep credentials out of runtime rows, snapshots, events, logs, reports and frontend state.
- No provider capability may be claimed above its evidence state.
- Do not silently fall back to a global provider or a newer connection settings version.
- No DB migration is applied without explicit approval. Migration files already present in the dirty tree are not proof that they were reviewed or applied.
- Do not restart services, push commits or commit additional work unless authorized.
- Record every test command, result, limitation and next action in this tracker or the relevant detailed task file.
- Keep `plans/KNOWN_ISSUES.md` updated for unresolved defects and blockers.

## 4. Active execution queue

### FSE-01 — Durable runtime data-connection identity

**Status:** IN PROGRESS — migration 036 applied and schema verified; restart-level verification pending  
**Priority:** P0  
**Relevant files:** `engine/strategyLoader.js`, `engine/core/runtime/RuntimeLifecycle.js`, `engine/core/runtime/RuntimeRegistry.js`, `engine/services/connectionRuntimeResolver.js`, runtime persistence tests, DB migrations.

**Problem:** The pre-036 schema cannot persist the provider connection/version selected by a runtime. Migration 036 and the repository/service changes now define durable PINNED, LEGACY and UNRESOLVED states. Exact historical connection revisions are stored separately from mutable current connection settings. Database application and restart-level verification remain pending.

**Acceptance criteria:**
- [x] Trace current connection settings persistence and migration state; verify live DB migration ledger and schema read-only.
- [x] Define immutable settings-version retrieval with encrypted credential snapshots and secret-free runtime pins.
- [x] Implement desired-state persistence for data connection ID and exact settings version; apply additive migration `036_connection_settings_versions_and_runtime_pins.sql`.
- [x] Implement exact historical revision lookup in the resolver; restore fails closed if the pinned revision is absent or unsafe.
- [x] Apply migration 036 in a single PostgreSQL transaction and verify its ledger entry, table, runtime columns and immutability trigger.
- [ ] Verify DB-backed save/restore and process-restart recovery after encryption is configured and runtimes are deliberately restarted.
- [x] Resolver fails closed for revoked connections, account mismatch and unavailable pinned versions; deletion is protected by FK and maps to unavailable history.
- [x] Never persist decrypted credentials in runtime metadata; desired-state tests assert the persisted values contain no secret fields.
- [x] New starts persist explicit `LEGACY` or `PINNED` mode. Pre-036 rows default to `UNRESOLVED` after migration and are not silently restored through the global provider.
- [ ] Add DB-backed tests for new runtime, process-restart restore, connection deletion, account/version FK enforcement and migration rollback.
- [x] Update `plans/KNOWN_ISSUES.md` and this tracker with current test evidence.

**Approval record:** Owen explicitly approved applying migration 036 on 2026-11-29. It was applied directly in a single transaction; the broad `db:migrate` command was intentionally avoided because it also runs legacy data migration and admin-seeding routines.

**Current evidence (2026-11-29):** PostgreSQL is reachable on localhost:5432. Migration `036_connection_settings_versions_and_runtime_pins` was applied successfully in one transaction and its exact filename is recorded in `schema_migrations`. Post-apply verification confirms the history table, all three runtime columns and immutable trigger exist. The history table contains **0 rows** because the only existing connection has plaintext credentials and was deliberately excluded from backfill. There are **3 ACTIVE runtimes**, all now `UNRESOLVED`; all 6 runtime rows are `UNRESOLVED`. The migration did not change their actual_state or stop them. They will not be auto-restored with a guessed legacy provider. A deliberate manual restart records `LEGACY` or `PINNED`. `RuntimeDesiredStateRepository` and `strategyLoader.js` persist/restore the pin; `ConnectionsService` writes each revision transactionally and `ConnectionRuntimeResolver` retrieves the exact historical revision rather than substituting the latest settings.

**Security blocker:** The live DB has one active Twelve Data connection whose credential value is plaintext; no `COREX_SECRETS_KEY` or previous key is configured in the loaded environment. Migration 036 omitted that revision from immutable history (0 history rows). New credential saves fail with `CONNECTION_ENCRYPTION_KEY_REQUIRED` instead of silently persisting plaintext. Configure the encryption key securely and re-save/rotate that connection before it can be used by the new runtime-scoped path. No credential value was read into output.

### FSE-02 — Provider connection lifecycle and isolation

**Status:** PARTIAL — provider-owned connector schema bootstrap and adapter correctness implemented; live verification and runtime recovery remain open  
**Acceptance criteria:**
- [x] Prove two concurrent runtimes can use different providers without cross-delivery.
- [x] Prove two concurrent runtimes can use separate connections of the same provider.
- [x] Enforce exclusive provider-instance ownership per runtime; reject shared instances before subscription mutation.
- [x] Suppress market-data delivery to PAUSED/STOPPING runtimes so teardown cannot receive new ticks.
- [x] Correct Yahoo Finance interval validation, weekly range calculation, request AbortSignal propagation and malformed OHLC rejection.
- [x] Correct File Data ISO timestamp parsing, OHLC validation, nullable volume semantics, replay-only capability declaration and multi-symbol history filtering.
- [x] Correct OANDA midpoint tick validation, event-time handling and distinction between provider price-count and traded volume.
- [x] Wire provider connector schemas into the account connector catalogue through trusted provider registration; new plugins can contribute manifests and schemas dynamically, while can-trade providers are blocked from account selection until read-only scope is proven.
- [x] Backtest provider port forwards AbortSignal, validates OHLC, and preserves unavailable volume as unknown through the package typed-array boundary.
- [x] Propagate per-runtime AbortSignal into historical warmup and legacy factory single-shot fetch; runtime termination aborts the warmup immediately and prevents later subscription/activation.
- [ ] Verify historical warmup, realtime subscription, reconnect and cleanup against controlled provider sessions.
- [ ] Introduce a reference-counted connection-keyed provider session pool only after lifecycle correctness is proven.
- [ ] Verify provider capability/evidence levels and avoid overstating vendor conformance.
- [ ] Retire the legacy global provider path only after every caller is migrated and tested.

### FSE-03 — Shared execution authority and Socket_X

**Status:** NOT COMPLETE  
**Acceptance criteria:**
- [ ] One server-owned execution authority for strategies, manual trading and Socket_X.
- [ ] Resolve user/account/mode/runtime/execution connection on the server.
- [ ] Enforce risk, authorization and idempotency in one place.
- [ ] Treat broker acknowledgement as acknowledgement, not a fill.
- [ ] Persist order/ack/fill/rejection lifecycle and reconcile confirmed broker events.
- [ ] Socket_X remains a transport adapter, not an independent execution engine.
- [ ] Keep LIVE disabled until real broker conformance and security gates pass.

### FSE-04 — Strategy engine and runtime lifecycle

**Status:** PARTIAL  
**Acceptance criteria:**
- [ ] Finish package-owned strategy authoring and validation contracts.
- [ ] Complete lifecycle delivery: start, market events, fills, stop and recovery.
- [ ] Resolve remaining strategy package P3/P4/P5/P6 dependencies through the formal roadmap.
- [ ] Verify no orphan runtimes, duplicate callbacks, listener leaks or unsafe recovery restarts.
- [ ] Prove multiple strategies can run concurrently with independent state and telemetry.

### FSE-05 — Backtest package end-to-end cutover

**Status:** PRODUCTION CUTOVER COMPLETE — live provider conformance remains part of FSE-02  
**Detailed authority:** `plans/tasks/BT-2.md`  
**Acceptance criteria:**
- [x] Legacy `BacktestManager` retired; `engine/services/backtestRunner.js` is the single production composition root and delegates simulation to `packages/corex-backtest`.
- [x] Worker pins strategy source, resolves the exact account-owned provider revision when supplied, constructs/connects the trusted plugin, and cleans it up.
- [x] Dataset/provider/strategy/execution/report/progress ports are composed around one frozen package spec.
- [x] Cancellation propagates through worker to AbortSignal and cleanup.
- [x] Report JSON/trade artifacts persist under the owning user and package metrics remain authoritative.
- [x] Legacy compatibility, differential and report golden regression gates were completed before cutover; migrated root tests target the package path.
- [ ] Complete live provider conformance and account-owned multi-runtime isolation under FSE-02/FSE-08.

### FSE-06 — Accounting and financial truth

**Status:** DESIGN / DISCOVERY  
**Acceptance criteria:**
- [ ] Close the approved A1 accounting decisions.
- [ ] Build the pure accounting domain and invariant tests.
- [ ] Add approved journal/persistence migrations and transactional inbox/outbox.
- [ ] Derive cash, positions, PnL, equity, exposure and margin from durable records.
- [ ] Verify PAPER first; LIVE only after broker reconciliation readiness.
- [ ] Keep BACKTEST books isolated per run.

### FSE-07 — Replacement console full-stack acceptance

**Status:** PARTIAL  
**Acceptance criteria:**
- [ ] Authenticated browser acceptance for Overview, Strategies, Runtimes, Backtests, Accounts and Settings.
- [ ] Account-aware data-connection selection and truthful provider health.
- [ ] Runtime telemetry, market candles and errors reflect actual backend events.
- [ ] Backtest progress, cancellation, reports and exports use the frozen backend contract.
- [ ] No fabricated balances, fills, health or performance metrics.
- [ ] Verify loading, empty, error, reconnect and permission states at desktop/tablet/mobile widths.
- [ ] Keep the legacy frontend until the replacement passes its cutover gate.

### FSE-08 — Security, recovery and production readiness

**Status:** BLOCKING / PARTIAL  
**Acceptance criteria:**
- [ ] Close strategy execution isolation and worker validation bypass findings.
- [ ] Verify HTTP and WebSocket identity consistency and account-scoped events.
- [ ] Verify migrations, backups, rollback and startup recovery.
- [ ] Exercise provider outage, broker outage, duplicate events, cancellation and partial startup.
- [ ] Run focused package, integration, database and browser workflows.
- [ ] Establish deployment, monitoring and incident recovery procedures.

---

## 5. Current next action

Continue FSE-02 with non-destructive provider/package work while FSE-01 waits on owner-side secure encryption-key setup. To finish FSE-01, configure `COREX_SECRETS_KEY` securely outside chat, re-save the existing Twelve Data connection so an encrypted immutable revision is created, then deliberately restart each of the three ACTIVE `UNRESOLVED` runtimes with its intended `LEGACY` or `PINNED` source. After that, verify DB-backed desired-state save/restore and process-restart recovery. Do not restart the engine or runtimes without Owen's explicit instruction.

## 6. Progress log

### 2026-11-28
- Created this rolling full-stack execution tracker and recorded local milestone commit `de33ad8`.
- Confirmed runtime provider selection was in memory but not included in desired-state SQL; migration 035 only added account ownership.

### 2026-11-29
- Verified PostgreSQL is reachable and migrations 001–035 were recorded as applied; preflight confirmed no duplicate connection/account pairs and no partial 036 schema.
- Created and then applied `db/migrations/036_connection_settings_versions_and_runtime_pins.sql` in one PostgreSQL transaction; the exact filename is recorded in `schema_migrations`. Post-apply checks confirm the history table, three runtime pin columns and immutable trigger. The safe history table has 0 rows because the only existing connection has plaintext credentials and was intentionally excluded.
- Implemented transactional connection revision writes in `packages/corex-accounts/src/connectionsService.js`, exact historical revision retrieval, encryption-key enforcement, and resolver fail-closed checks.
- Desired-state repository/strategyLoader now persist and restore exact provider connection ID + settings version, with explicit `LEGACY`/`PINNED` modes; `UNRESOLVED` pre-migration active rows are skipped until manually restarted and classified. Credentials remain outside runtime rows.
- Focused verification: **6 suites / 40 tests PASS** across ConnectionsService, ConnectionRuntimeResolver, RuntimeDesiredStateRepository, RuntimeDataConnection, RuntimeStartOwnership and strategy lifecycle persistence (the last three required Jest `--forceExit` because of open handles). Added a startup test proving an `UNRESOLVED` pre-migration runtime is not restored against a guessed global provider. Syntax checks passed for the modified JS implementation/test files.
- Security blocker discovered: the one active DB connection has plaintext credentials and no current/previous encryption key is configured. The new save path rejects plaintext fallback; configure the key and re-save the connection before using it. No credential values were displayed.
- Post-apply DB verification: migration ledger entry present; history table exists; runtime connection ID/version/mode columns exist; immutable trigger exists; **0** safe history rows; **3** ACTIVE runtimes are `UNRESOLVED`; **6** total runtime rows are `UNRESOLVED`. The migration did not change actual_state or stop any runtime.
- No engine restart, runtime restart, `.env` edit, credential edit, commit or push. Only migration 036 and its ledger entry were written. Next: configure the encryption key securely, re-save the existing connection, deliberately restart the three ACTIVE `UNRESOLVED` runtimes with the intended source mode, then exercise DB-backed save/restore and process-restart recovery.
- Provider package quality pass: Yahoo Finance forwards per-request AbortSignal through yahoo-finance2 v4, validates intervals/limits and weekly ranges, and rejects malformed OHLC. File Data parses ISO/epoch timestamps, validates OHLC, preserves missing volume, filters multi-symbol files, returns cancellable replay handles, tags replay ticks with source identity, and rejects malformed/empty datasets. OANDA validates bid/ask/event time, records provider price-count separately from traded volume, reconnects after stream loss with capped exponential backoff, and uses a heartbeat watchdog; all reconnect tests are synthetic, not live conformance. Yahoo also passed a public unauthenticated live smoke for AAPL, BTC/USD and EUR/USD daily bars; normalized samples are retained in `test/fixtures/yahoo/live-history-sample.json`, but this is only narrow observed evidence, not broad provider conformance.
- Backtest provider boundary: `fetchGuardedHistory` forwards AbortSignal and rejects invalid OHLC/volume; `createEngineProviderPort` carries nullable volume through the package typed-array boundary as `NaN`, and `SimulationRunner` converts it back to `null` for strategies. CSV dataset bars follow the same unknown-volume rule. Provider settings hash is included in the frozen backtest spec identity.
- Verification after provider fixes: full `packages/corex-market-data` suite **15 suites / 247 tests PASS**; `packages/corex-backtest` **11 suites / 51 tests PASS**; `packages/corex-accounts` **1 suite / 11 tests PASS**. Focused root provider/runtime/backtest regression: **11 suites / 71 tests PASS**. Updated package AGENTS and provider contract with current architecture and FSE-01 migration status.
- Provider connector schemas are now plugin-contributed and dynamically forwarded into `corex-accounts`; `ProviderPluginRegistry` also registers manifests for new evidence-backed providers. `corex-accounts` no longer hard-codes the data-provider catalogue. Account connector schemas are currently contributed by Twelve Data and Yahoo; File remains dataset-owned (not an account connection), and OANDA remains intentionally unselectable because its descriptor is `can-trade` until read-only token scope is proven. Live Twelve Data/Yahoo/OANDA observations, provider pool and retirement of remaining no-pin/global DataProviderFactory callers remain open. No real provider credential was used.
- OANDA security review: official v20 documentation says the personal access token is used for REST v20 API access, which includes both pricing and order/trade endpoints; the official API comparison does not document read-only access. OANDA therefore remains `can-trade` and has no account connector schema. References: https://developer.oanda.com/rest-live-v20/introduction/ and https://developer.oanda.com/rest-live-v20/api-comparison/.
- Backtest provider integration now runs through the consolidated package composition root, not the retired `BacktestManager`: the route verifies account ownership and queues a secret-free provider pin; the worker re-resolves the exact immutable revision, constructs/connects the plugin and cleans it up; `backtestRunner` passes it through `createEngineProviderPort`. Pinned jobs never fall back to the global provider. Provider settings hash is included in the frozen spec/idempotency identity. `fetchGuardedHistory` forwards AbortSignal and validates OHLC; unknown volume remains null through package bar packets.
- MarketFeed isolation hardening: added a WeakMap ownership guard so one provider object cannot be shared by multiple runtime IDs; moved ownership checks before subscriber mutation and releases the owner claim only after successful provider cleanup. Added a regression proving the second runtime is rejected without gaining a subscription. Verification at that checkpoint: **15 suites / 248 tests PASS**; object-level ownership and source routing are covered, not real-provider conformance.
- Runtime warmup cancellation: each boot now creates an AbortController stored on its reservation and committed runtime entry. `terminate()` aborts it before cleanup; `_warmup` forwards the signal to the selected provider or legacy factory, races the history request against abort (so even a non-cooperative provider cannot hold the boot open), checks cancellation before ingesting bars, and the boot ownership gate refuses activation after abort. Added a hanging-history regression proving termination completes, the boot rejects with `RUNTIME_ABORTED`, no feed subscription occurs, and provider/strategy cleanup happens once. DataProviderContract documents the optional signal and DataProviderFactory forwards it on the single-shot warmup path.
- Warmup-cancellation verification: `npm test -- --runInBand packages/corex-market-data/test --forceExit` — **15 suites / 249 tests PASS**. Runtime integration/regression: `npm test -- --runInBand --runTestsByPath engine/test/runtimeDataConnection.test.js test/runtimeExclusivity.test.js test/runtimeOwnership.test.js test/strategyLifecyclePersistence.test.js --forceExit` — **4 suites / 57 tests PASS**. Runtime ownership test mock was updated to expose the new trusted-plugin schema registration hook and its existing `MarketFeed.subscribe` assertion now includes the already-required third `null` provider-context argument.
- Concurrent provider isolation: RuntimeLifecycle integration regressions boot two accounts concurrently with separate connection IDs/settings versions. One test uses distinct instances of the same Twelve Data plugin; another uses separate Twelve Data and OANDA plugin instances and sends provider-tagged ticks through MarketFeed, proving each strategy receives only its own source. Stopping runtime A cleans only provider A; runtime B remains registered until independently stopped. The focused runtime suite is now **6/6 tests PASS**; combined lifecycle/ownership/recovery checks are **4 suites / 59 tests PASS**. This is controlled plugin/transport testing, not live vendor evidence.
- MarketFeed now drops tick/bar delivery for any runtime whose registry `actualState` is not `ACTIVE`, preventing new callbacks from entering PAUSED/STOPPING strategies during teardown. Added paused/stopping regression coverage and updated the existing subscription fixtures to use explicit ACTIVE state. Final package verification: **15 suites / 250 tests PASS**; focused MarketFeed + subscription + runtime integration: **3 suites / 17 tests PASS**. Syntax checks passed for 10 changed JS files and scoped `git diff --check` passed.
- Scope limits remain: this is deterministic mocked lifecycle verification, not live vendor reconnect or transport cancellation evidence. It does not establish concurrent different-provider cross-delivery or restart recovery.
