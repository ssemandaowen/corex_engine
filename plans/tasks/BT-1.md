# BT-1 — corex-backtest package core

Status: DONE — Owen accepted checkpoint 3 on 2026-11-24. Engine adapters and parity are BT-2 scope.
Owner: ChatGPT
Scope: BT-1 package core. Engine integration and legacy cutover remain separately gated.

## Implemented

### Core and data
- Package manifest, public exports, module alias/Jest mapping, README and architecture dependency-boundary test.
- BacktestSpec v1 is JSON-cloned, validated, deeply frozen and assigned a canonical SHA-256 idempotency key.
- Provider-backed requests pin providerId, connectionId, settingsVersion, non-secret effective options and a canonical settingsHash.
- Provider credential-like fields are rejected at the package boundary. Engine adapters must resolve credentials through the secret vault.
- Provider and dataset data have distinct ports; both return the same streaming BarSource contract.
- BarSource streams CSV/gzip through Node streams/readline/zlib, emits typed-array chunks, enforces compressed/expanded byte ceilings, and validates OHLCV and strictly increasing timestamps.

### Protocols and events
- Added normative docs/PROTOCOLS.md for request, provider, data, strategy, execution, event, metrics and report protocols.
- Added a versioned domain event envelope with request/runtime correlation, event ID, sequence, timestamp, payload and sensitive-field rejection.
- runBacktest emits accepted, validating, provider-resolved, data-loading, data-ready, simulation-started, progress, metrics-updated, completed, failed/cancelled domain events through an injected event port. Asynchronous progress-port delivery and domain-event publication are awaited in order before simulation continues.
- Domain events are emitted only through the injected EventPort. Mapping to the CoreX event bus, job-worker IPC and WebSocket transport is BT-2 engine-adapter work.

### Strategy and execution
- SimulationRunner consumes normalized bars in chunks, checks cancellation per bar and after yields, enforces strategy execution budgets and forwards normalized intents. Each row is copied into a distinct frozen bar object shared by broker and strategy, preventing later chunk iterations from mutating previously retained bar references.
- SimulationRunner accepts one normalized intent or an ordered intent list for same-bar execution sequences. The StrategyPort remains injected; mapping the actual CoreX Strategy lifecycle and deferred flips is BT-2 engine-adapter work. runBacktest destroys loaded strategy adapters during cleanup when they expose destroy().
- Broker adapter is intended to own fills, costs, position accounting and all protection behavior. Current legacy BacktestDriver does not yet satisfy that protocol.

### Metrics and reports
- Added metrics contract version 1 with declared units and metric definitions; snapshots include metricsVersion and barsPerYear.
- Metrics include initial capital, ending equity, total return, max drawdown, Sharpe, bars processed, trade count, win/loss counts, win rate, gross profit/loss and total commission.
- runBacktest validates the metrics snapshot, commits through ReportPort and aborts the report writer on failure when supported.
- ReportPort contract is defined and tested through the package orchestration. Its engine persistence adapter remains BT-2 work; no DB writes or migrations were made.

## Verification

- Package-local Jest: 11 suites / 47 tests PASS, exit 0, latest run after async delivery ordering, credential-field rejection, immutable bar ownership and declared package-entrypoint resolution were regression-tested.
- No engine adapter tests were retained in BT-1; adapters are explicitly gated to BT-2.
- Root alias smoke test: require(corex-backtest) resolves; exports include runBacktest, provider settings resolver, event factory and metrics contract.
- Prior BT-0c golden assertions: 3/3 PASS, but Jest did not exit because existing asynchronous handles remain open; clean process termination is not established.
- Prior root suite baseline: 177 suites passed / 2 failed; 1,370 tests passed / 8 failed in test/symbolBinding.test.js and test/IndicatorDispatch.test.js. This is historical, not a fresh root-suite run.
- No root-wide test run was performed during this continuation.

## Known issues / cutover blockers

1. Provider settings resolution is not available as a complete runtime path. ProviderManifest has no per-provider settings schema; DataProviderFactory exposes one process-wide active provider. connectorSettingsService discards the non-secret config argument, ConnectionsService returns config:{} and omits connection_id, and migration 021's user_connector_settings table has no runtime readers. A per-request connection/settings resolver and versioned persistence contract are required before provider adapter integration. No DB migration or writes were made.
2. Current BacktestManager still owns signal normalization and _checkProtections. Current BacktestDriver fills orders but does not demonstrate equivalent SL/TP/trailing behavior. Do not remove legacy protection checks until ownership and parity are proven.
3. SIM-08: BacktestDriver partial EXIT removes the entire position even when quantity is partial. Fix and test partial residual quantity before cutover.
4. StrategyPort is defined but the production Strategy adapter is not part of BT-1. BT-2 must preserve actual Strategy.onBar normalization, first-bar onStart behavior, deferred _flipNext ordering and StrategyPositionManager versus broker state. runBacktest invokes optional adapter.destroy(); any onStop behavior must be included in differential review.
5. BacktestDriver does not currently expose a stable closed-trade ledger matching the new getTrades contract. Map trades and costs without double-counting commissions.
6. Metrics v1 does not yet expose balance, realized/unrealized PnL, profit factor, exposure, average trade or duration. Do not synthesize them. Partial-close aggregation policy must be explicit because it changes trade count and win rate.
7. Event and report engine adapters are not part of BT-1. BT-2 must map versioned events to the existing worker/event-bus/WebSocket protocol and implement report persistence with explicit file-versus-database commit status; legacy _saveToDatabase currently swallows DB failures.
8. Existing golden harness has an open-handle issue. Assertions passed; clean exit is not established.
9. Historical root suite failures remain in the two named suites; not re-run in this continuation.

## Checkpoint 3 technical review (2026-11-24)

- Package-local suite re-run: 11 suites / 47 tests PASS, exit 0.
- Public package-directory require smoke test: PASS for runBacktest, resolveSpec, resolveProviderSettings, createBacktestEvent, assertMetricSnapshot, BarSource and SimulationRunner.
- Review found terminal progress delivery was not awaited at PERSISTING / successful COMPLETE, and failure COMPLETE delivery was also fire-and-forget. Fixed all three paths and added a gated regression test proving report commit waits for PERSISTING delivery and runBacktest does not return before successful COMPLETE delivery.
- Technical review: package-core gate GREEN. Owen formally accepted checkpoint 3 and authorized BT-2 on 2026-11-24.

## Acceptance / next gate

- Package core and contracts are accepted at 11 suites / 47 tests. Formal checkpoint 3 accepted by Owen on 2026-11-24.
- BT-2 is authorized and owns engine adapters, worker wiring, report persistence, route/API contract verification and legacy cutover evaluation.
- No BacktestManager deletion or bypass until exact golden parity, caller audit and all execution ownership defects are resolved or explicitly retained as blockers.
- Protected database migrations remain outside this authorization; provider settings persistence must use existing supported contracts or return for separate approval.
