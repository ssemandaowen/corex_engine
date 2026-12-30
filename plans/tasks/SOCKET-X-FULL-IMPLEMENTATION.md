# Socket_X — Complete Implementation

**Status:** IN PROGRESS (`B13` in main checkout; tracked as `B12` in `corex_socketx`)
**Owner:** Owen Ssemanda
**Implementation lead:** ChatGPT / CoreX agent swarm (shipped from `corex_socketx` onto `r2/runtime-correctness-and-security` @ `7b08f15`)
**Branch:** `r2/runtime-correctness-and-security` (originated on `socket-x/full-implementation`)
**Scope:** complete Socket_X universal integration implementation

## Objective

Implement Socket_X as CoreX communication and integration infrastructure, with:

- one server-owned execution and risk authority;
- explicit account, connection, runtime and plugin identity;
- durable command/task processing and idempotency;
- plugin and connection lifecycle management;
- dynamic capability discovery;
- REST, WebSocket, webhook and local connector transports;
- MT5 as a provider-neutral integration plugin;
- frontend API contracts recorded in Google AI Studio backlog;
- no local frontend UI implementation.

## Protected boundaries

- `RuntimeRegistry` remains the sole runtime owner.
- BrokerContract/BaseBroker/RuntimeBrokerFactory remain below the execution authority.
- LIVE remains disabled until separate real-broker conformance is achieved.
- Do not reintroduce OANDA or MT5 as live-selectable connectors.
- Preserves A1–A4 accounting engine, `accountingExecutionService` fill wiring, `wsTicketService` `/ws` authentication, and `AbortController` job cancellation in `corex`.
- No broad migration application.
- No `npm run build`.
- Preserve all unrelated existing work.

## Acceptance criteria

- Socket_X starts and stops with CoreX — YES: the execution chain starts/stops via `engine/services/socketXExecutionService.js` and the `/socketx` transport is mounted/unmounted by `engine/server.js` + `engine/services/socketXTransport.js`, both driven from `index.js`.
- Every order source reaches one execution authority — YES for the composed chain: `SocketXInbox` → `socketx.command` job → worker IPC → `SocketXCommandExecutor` → `ExecutionAuthority`. Direct broker fallback in `RiskGateway` remains removed (fails closed when `ExecutionAuthority` is absent).
- Envelope and protocol versions are validated — 1.0 and 2.0 envelope support implemented; unsupported versions rejected.
- Request, response, ack, event, error and heartbeat contracts are implemented — foundations present; durable ingress and worker dispatch not connected end-to-end.
- Duplicate and retry identities are durable or reconciliation-safe — durable at the inbox/job layer: `SocketXInbox.submit()` → `jobQueue.enqueueIdempotent()` (PostgreSQL advisory lock + persisted `inbox.idempotencyKey`). `ExecutionAuthority._dedup` is a bounded process-local cache only. Stale `socketx.command` jobs become `RECONCILIATION_REQUIRED`, never silently requeued.
- Plugin and connection lifecycle APIs work independently — foundations implemented (`PluginManager`, `ConnectionManager`); read-only discovery is mounted at `/api/integrations` and `/api/capabilities`; mutating plugin/connection/operation HTTP routes remain unmounted.
- Multiple connections per plugin coexist — foundation supports; no production multi-connection verified.
- Account/runtime/connection identities cannot cross-contaminate — the production `SocketXExecutionService` wires `SocketXIdentityResolver`; `SocketXCommandExecutor` re-derives account/runtime/mode from the persisted job identity and never trusts the message. Mounted with the resolver injected; the remaining work is a real-credential PAPER observation.
- Existing `/ws` WebSocket remains the real-time surface unless separately approved — YES, confirmed unmodified (uses `wsTicketService` / `createWsUpgradeAuthenticator`).
- MT5 is represented as an external integration contract, not a competing bridge — confirmed; legacy `mt5Bridge` / `mt5Controller` / `bridgeController` remain retired in `corex`.
- Frontend UI changes are not implemented locally — YES, confirmed.
- All frontend-facing API changes are recorded in `plans/GOOGLE_AI_STUDIO_FRONTEND_BACKLOG.csv` — YES, recorded.
- No normal database migration is applied — YES for this Socket_X shipment: it adds no migration and performs no DB mutation. (Earlier accounting migrations 037/038 are already applied to `corex_engine`; see `plans/KNOWN_ISSUES.md` §58.)

## Remaining blockers

| # | Blocker | Current state | Required |
|---|---------|--------------|----------|
| 1 | `/socketx` transport mount and startup shutdown wiring | **DONE**: `engine/services/socketXTransport.js` mounts a `noServer` WebSocket transport; `engine/server.js` routes `/socketx` to it and closes it on shutdown; `index.js` starts the execution chain before the server listens. Verified: `engine/test/serverSocketXLifecycle.test.js` + `engine/test/socketXTransportMount.test.js` pass (real wire tests) | Real-credential PAPER observation (see gate 7) |
| 2 | Persistent execution deduplication and reconciliation | **DONE (verified against real PostgreSQL)**: `SocketXInbox` → `jobQueue.enqueueIdempotent` (advisory lock + persisted payload key) survives a closed/reopened pool and concurrent duplicates; `ExecutionAuthority._dedup` is only a bounded process-local cache | Keep; no further work |
| 3 | Code-level LIVE denial at authoritative execution boundary | **DONE**: `ExecutionAuthority.submit()` returns `REJECTED / LIVE_EXECUTION_DISABLED` before risk or broker dispatch when the resolved runtime mode is LIVE; `SocketXCommandExecutor` denies again before calling the authority. Verified in `test/executionAuthority.test.js` and `test/socketXExecutionConvergence.test.js` | Keep until real-broker conformance; add broker reconciliation separately |
| 4 | Production inbox-to-worker command dispatch wiring | **DONE (chain + real-DB restart evidence)**: `SocketXServer.onCommand` → `SocketXInbox` → `corex_jobs` `socketx.command` → worker → IPC → `SocketXCommandExecutor` → `ExecutionAuthority` → terminal operation published. `test/socketXJobDurability.postgres.test.js` (3 tests) PASS against disposable PostgreSQL proves duplicate messageId resolves to same job after pool restart and stale row → `RECONCILIATION_REQUIRED` without re-execution | Keep; broker-level failure injection remains blocked with gate 7 |
| 5 | Account/runtime protocol identity compatibility against `packages/corex-gateway/AGENTS.md` | `SocketXIdentityResolver` is injected into the mounted server; scope is re-derived from persisted job identity via `SocketXCommandExecutor.resolveJob()`, never from the message. `/ws` remains a separate authenticated surface with its own ticket flow. Verified in `test/socketXIdentityResolver.test.js` and `test/socketXTransportIdentity.test.js` | Real-credential PAPER observation |
| 6 | Failure injection and restart-recovery verification | **DONE for the job layer**: `test/socketXJobDurability.postgres.test.js` proves restart-safe duplicate resolution, concurrent dedupe, and stale-lock → `RECONCILIATION_REQUIRED` with no re-execution on real PostgreSQL. Unit coverage pins identity rejection, LIVE denial and unknown outcome. Verification run: all 9 Socket_X suites / 40 tests PASS (see `SOCKET-X-COMPLETION.md`) | Broker-level failure injection remains blocked with gate 7 |
| 7 | Explicit LIVE denial + real broker conformance | LIVE remains unavailable; no real MT5/LIVE broker credentials for end-to-end verification. LIVE denied in code at `ExecutionAuthority.submit()` before risk or broker dispatch | Document blocker; do not enable LIVE or real-broker verification without required environment |

Keep LIVE denied at `ExecutionAuthority`; do not claim LIVE or real-broker PAPER end-to-end verification without the required real environment.

### Progress — 2026-12-12 — `/socketx` mounted for PAPER (owner-approved)

Owner approval obtained before mounting. Changes:

- `engine/services/socketXTransport.js` (new) — `noServer` WebSocket transport owned by the engine (not the protocol package). Resolves the protocol server lazily per connection; a connection arriving before the execution chain exists is closed with code `1011` instead of hanging.
- `engine/server.js` — the single upgrade dispatcher now routes `/socketx` to the transport and closes it during `stop()`; `/ws` and the REST routes are unchanged.
- `index.js` — the Socket_X execution chain starts before the HTTP server listens, so `/socketx` cannot accept a command before its worker bridge and authority exist.
- `engine/core/engine.js` — stale "transport disabled" comment/log replaced with the actual mounted state.
- `engine/test/serverSocketXLifecycle.test.js` — updated: `/socketx` upgrades are delegated to the transport, unknown paths are still rejected, shutdown closes the transport.
- `engine/test/socketXTransportMount.test.js` (new) — real wire tests: an actual WebSocket upgrade reaches the protocol server, a pre-start connection closes with `1011`, an unmounted transport reports `false`, and a real client command travels transport → protocol → inbox → worker handler → authority → FILL.

LIVE remains denied in code (`LIVE_EXECUTION_DISABLED`), so "PAPER only" is enforced at the execution boundary rather than by the transport.

Verification actually run:

- `npx jest engine/test/serverSocketXLifecycle.test.js engine/test/socketXTransportMount.test.js test/socketXExecutionConvergence.test.js test/executionAuthority.test.js test/socketXIdentityResolver.test.js test/socketXTransportIdentity.test.js test/socketXProtocolCompatibility.test.js test/riskGateway.wiring.test.js engine/test/serverIntegrationRoutes.test.js --runInBand` → **9 suites / 40 tests PASS** (2026-12-13, current session).
- `npm --prefix packages/corex-gateway test -- --runInBand` → **7 suites / 106 tests PASS**.
- `npx jest engine/test/engineStopRuntimes.test.js test/engine-warmup-dispatch.test.js engine/test/serverIntegrationRoutes.test.js --runInBand` → **3 suites / 14 tests PASS**.
- `test/socketXJobDurability.postgres.test.js` → **1 suite / 3 tests PASS** against disposable PostgreSQL (run earlier in this workstream, code unchanged since).
- `node --check` → syntax OK on all Socket_X runtime modules (no source files modified in this session; foundations complete).

Still unverified / not done:

- No real-credential PAPER run against a live broker; connection, HELLO and command dispatch are proven on a real local WebSocket with an in-memory queue and mock authority.
- No broker conformance; LIVE stays denied by code at `ExecutionAuthority.submit()`.
- No commit, push, migration or build.

Exact next action: with PAPER broker credentials present, connect a controller client to `ws://<host>:<port>/socketx`, complete HELLO, submit one BUY and confirm one FILL plus one `corex_jobs` row; then record the observation here. Until then, real-credential PAPER observation, broker conformance, and LIVE enablement remain blocked (see §5 blocker 7).

### Progress — 2026-12-12 — durable restart evidence (B13 remaining gate)

Owner / agent: OpenCode
Status: READY FOR MOUNT APPROVAL (transport still unmounted)
Branch: `r2/runtime-correctness-and-security`

Added `test/socketXJobDurability.postgres.test.js` (skipped unless `COREX_JOB_TEST_DATABASE_URL` is set; self-provisions `users` + `013_jobs_queue.sql` DDL and deletes its own rows):

1. A duplicate `messageId` resolves to the same persisted job id after the connection pool is closed and rebuilt (simulated restart), and exactly one row exists in `corex_jobs`.
2. A claimed `socketx.command` whose worker dies (lock aged out) is marked `failed` with `operationStatus = RECONCILIATION_REQUIRED` / `reasonCode = SOCKETX_EXECUTION_OUTCOME_UNKNOWN`; the inbox reports `RECONCILIATION_REQUIRED` after restart and `claimNext` never returns it again.
3. Four concurrent duplicate submissions persist exactly one job.

Verification actually run against a disposable local PostgreSQL database (`corex_jobtest_*`, created and dropped in this session; never the application database):

- `npx jest test/socketXJobDurability.postgres.test.js --runInBand` → **1 suite / 3 tests PASS** (real DB).
- Same suite without `COREX_JOB_TEST_DATABASE_URL` → **1 suite skipped / 3 tests skipped**, so CI stays green without a database.
- `npx jest test/socketXExecutionConvergence.test.js test/executionAuthority.test.js test/socketXIdentityResolver.test.js test/socketXTransportIdentity.test.js test/socketXProtocolCompatibility.test.js test/riskGateway.wiring.test.js engine/test/serverSocketXLifecycle.test.js engine/test/engineStopRuntimes.test.js --runInBand` → **8 suites / 33 tests PASS**.
- `npm --prefix packages/corex-gateway test -- --runInBand` → **7 suites / 106 tests PASS** (re-run earlier in this workstream, unchanged code since).

Still unverified / not done:

- ~~`/socketx` remains unmounted in `engine/server.js`; mounting (PAPER only) needs Owen's approval.~~ **Mounted 2026-12-12 after approval** — see the mount section below.
- No broker-level failure injection or broker conformance; LIVE stays denied by code.
- No commit, push, migration or build; pre-existing dirty/untracked work was preserved.

Exact next action: ~~request approval to mount `/socketx`~~ (done) → with PAPER broker credentials present, connect a controller client, complete HELLO, submit one BUY and confirm one FILL plus one `corex_jobs` row.

### Handoff — 2026-12-12 — Shipped to main `corex` checkout (`7b08f15`)
Owner / agent: Antigravity
Status: IN_PROGRESS
Branch: `r2/runtime-correctness-and-security` (base `7b08f15`)
Completed:
- Shipped all Socket_X foundations, tests, discovery routes, inbox/worker scaffolding, and documentation from `C:\Users\SBUM\Desktop\corex_socketx` into `C:\Users\SBUM\Desktop\corex`.
- Reconciled overlaps against `7b08f15`: preserved `wsTicketService` `/ws` authentication, `accountingExecutionService` fill handler lifecycle, `AbortController` job cancellation, `Account` brokerBinding validation, `SignalProcessingEngine` `positions` snapshot shape, and retired `mt5Bridge` removals.
- Preserved fill pass-through fields (`executionId`, `filled`, `quantity`, `symbol`, `side`, `commission`, `timestamp`) in `ExecutionAuthority.submit()` return envelopes so `MarketFeed._dispatchFill()` remains functional when `executionAuthority` is wired.
- Aligned `ConnectionManager` and `pluginManager.test.js` with `ConnectionsService.saveConnection(accountId, connectorType, config, credentials)` and `revokeConnection(connectionId, accountId)`.
- Kept `/socketx` unmounted and worker command execution disabled.
May another agent continue? YES — continue with B13 blockers or unified accounting work in `C:\Users\SBUM\Desktop\corex`.

### Verification — 2026-12-12 — post-ship test run in the main `corex` checkout

Commands actually run in `C:\Users\SBUM\Desktop\corex` after shipping, with results:

- `npm --prefix packages/corex-gateway test -- --runInBand`
  - **7 suites passed, 106 tests passed.**
  - Covers `socketx.test.js`, `account_socketx.test.js`, `socketx.authVerifier.test.js`, `socketx.inbox.test.js`, `capabilityRoutes.test.js`, `pluginManager.test.js`, `TradingAccountRepository.test.js`.
- `npx jest test/executionAuthority.test.js test/socketXIdentityResolver.test.js test/socketXProtocolCompatibility.test.js test/socketXTransportIdentity.test.js test/riskGateway.wiring.test.js test/engine-warmup-dispatch.test.js engine/test/engineStopRuntimes.test.js engine/test/serverSocketXLifecycle.test.js engine/test/serverIntegrationRoutes.test.js --runInBand`
  - **9 suites passed, 39 tests passed.**
- `npx jest test/accounting --runInBand`
  - **3 suites passed, 2 skipped; 39 tests passed, 17 skipped.**
  - The 2 skipped suites are the real-PostgreSQL suites, gated on `COREX_ACCOUNTING_TEST_DATABASE_URL`.
- `node --check` on the 11 shipped/modified runtime modules: **syntax-ok**.
- `git diff --check`: only LF→CRLF working-copy warnings after removing three trailing-whitespace lines from `engine/workers/jobWorker.js`.

Reconciliation decisions confirmed by the diffs (main `corex` is the newer, authoritative version and was kept):

- `engine/server.js` retains `wsTicketService` / `createWsUpgradeAuthenticator`, `accountingExecutionService`, and no retired `mt5Bridge`/`bridgeController`/`mt5Controller` routes.
- `engine/core/engine.js` retains `SocketXServer` import + `verifyToken`, `ExecutionAuthority` wiring, and `_wireSocketX()` still logs "Socket_X command transport disabled pending execution-boundary verification". `/socketx` is absent from `engine/server.js`.
- `engine/core/execution/ExecutionAuthority.js` keeps `stopPrice` normalization and the richer result envelope (`executionId`, `filled`, `quantity`, `symbol`, `side`, `commission`, `timestamp`).
- `ConnectionManager` matches `ConnectionsService.saveConnection(accountId, connectorType, config, credentials)` / `revokeConnection(connectionId, accountId)`.
- `jobWorker.js` keeps `AbortController` cancellation and passes both `isAbortRequested` and `signal` to the handler.
- `test/riskGateway.wiring.test.js` supplies `getPositionSnapshot() => ({ positions: {...} })`, matching `SignalProcessingEngine` line 55.

Security scan of shipped source: no hardcoded credentials, endpoints, `process.env` reads, or retired MT5 bridge references. No commit, push, migration or build was performed; all pre-existing dirty/untracked work was preserved.

### Progress — 2026-12-12 — execution convergence (B13 blockers 2–4)

Owner / agent: OpenCode
Status: IN PROGRESS (transport still unmounted)
Branch: `r2/runtime-correctness-and-security`

Completed:

- `engine/core/execution/ExecutionAuthority.js`
  - Code-level `LIVE_EXECUTION_DISABLED` rejection before risk or broker dispatch for any resolved LIVE runtime (not dependent on UI hiding or transport unmount).
  - `_dedup` is now explicitly a bounded, process-local replay cache; durable duplicate authority is the inbox/job key.
- `engine/core/execution/SocketXCommandExecutor.js` (new)
  - Parent-side IPC endpoint: re-derives account/runtime/mode through `SocketXIdentityResolver.resolveJob()` from the **persisted** job identity, then submits through `ExecutionAuthority`.
  - Denies LIVE again before dispatch, records `RECONCILIATION_REQUIRED` (no blind retry) on `SOCKETX_EXECUTION_OUTCOME_UNKNOWN`, and publishes terminal operation status.
- `engine/services/socketXExecutionService.js` (new)
  - Builds the one chain: `SocketXServer.onCommand` → `SocketXInbox` → `corex_jobs` → worker → IPC → executor → authority.
  - Registers `JobWorkerSupervisor.setSocketXExecutionHandler` / `setSocketXTerminalHandler` — previously never called in production.
- `index.js`
  - Starts the service before `jobWorkerSupervisor.start()` when a DB is configured; stops it during graceful shutdown.
- `test/socketXExecutionConvergence.test.js` (new)
  - LIVE denial at authority and executor; identity re-resolution; durable duplicate rejection; unknown-outcome reconciliation; full command → inbox → worker handler → authority → client fill path.

Verification actually run in `C:\Users\SBUM\Desktop\corex`:

- `npx jest test/socketXExecutionConvergence.test.js --runInBand` → **1 suite / 7 tests PASS**.
- `npx jest test/executionAuthority.test.js test/socketXIdentityResolver.test.js test/socketXTransportIdentity.test.js test/socketXProtocolCompatibility.test.js test/riskGateway.wiring.test.js engine/test/serverSocketXLifecycle.test.js engine/test/engineStopRuntimes.test.js --runInBand` → **7 suites / 26 tests PASS**.
- `npm --prefix packages/corex-gateway test -- --runInBand` → **7 suites / 106 tests PASS**.
- `npx jest engine/test/serverIntegrationRoutes.test.js test/engine-warmup-dispatch.test.js --runInBand` → **2 suites / 13 tests PASS**.
- `node --check` on the modified/new runtime modules → syntax OK.

Still unverified / not done:

- ~~`/socketx` remains unmounted in `engine/server.js`; the composed server instance is held by `socketXExecutionService.getServer()` for the later, separately approved mount.~~ **Mounted 2026-12-12 after owner approval** — see the mount section below.
- No real-PostgreSQL restart/stale-lock/failure-injection test was run. The durable duplicate and `RECONCILIATION_REQUIRED` behaviour is pinned by unit tests and by the existing `jobQueue` SQL paths, not by a live DB run in this session. → **Closed later on 2026-12-12**: see "durable restart evidence" below (`test/socketXJobDurability.postgres.test.js`, 3 tests PASS against a disposable database).
- No broker conformance; LIVE stays denied.
- No commit, push, migration or build was performed; pre-existing dirty/untracked work was preserved.

Exact next action: add a real/disposable-PostgreSQL restart test that proves (a) a duplicate `messageId` resolves to the same inbox row after process restart and (b) a stale `socketx.command` row becomes `RECONCILIATION_REQUIRED` without re-execution. Then request approval to mount `/socketx` for PAPER only. → **Done 2026-12-12**; see the durable restart evidence section.
