# DATA-01 — Historical candle endpoint through account-owned provider connections

**Status:** IN VERIFICATION — provider-backed endpoint implemented; route/provider contract tests pass.  
**Started:** 2026-12-20  
**Finding:** CX-AUD-33

## Confirmed defect

- GET /api/data/candles called historicalCache.fetch({symbol,timeframe,startDate,endDate}).
- The historicalCache service exposes only save(symbol,timeframe,data), get(symbol,timeframe) and invalidation methods; fetch() does not exist.
- The previous route had no explicit accountId or connectionId, so it could not resolve an account-owned provider connection.
- The legacy cache key is global by symbol/timeframe and is not safe to reuse for account-owned FileDataProvider/user datasets without a scope namespace.

## Implemented API contract

GET /api/data/candles requires:
- accountId — owned active trading account.
- connectionId — active installed data-provider connection belonging to that account.
- symbol — non-empty symbol.
- timeframe — must be declared by the selected provider manifest.
- limit — optional positive integer, default 500, maximum 5000 and provider-specific maxBars.
- settingsVersion — optional positive integer to pin an immutable connection revision.

The route rejects startDate/endDate with DATE_RANGE_NOT_SUPPORTED because the current provider contract supports bounded outputsize, not explicit from/to range requests.

## Implementation

- Validates account ownership and active status before resolving the connection.
- Uses ConnectionRuntimeResolver with purpose=data; it verifies exact account+connection ownership, plugin installation, active status, credential completeness/encryption, config schema and settings version.
- Uses ProviderPluginRegistry.create() to build an isolated provider instance from the connection's config and server-side credentials. No DataProviderFactory compatibility API or process-global provider is used.
- Connects, fetches bounded history with AbortSignal, validates normalized OHLCV bars, cleans up the provider and maps upstream failures to stable API errors without exposing provider messages or credentials.
- Enforces a 20-second timeout, aborts on client disconnect, and sets Cache-Control: no-store.
- Does not use the legacy global HistoricalCache. Repository search found no active get/save/invalidate call sites; settingsController contained an unused import, which was removed. The service itself is retained pending an explicit retirement decision. A future cache must be namespaced by account, connection, settings revision, provider, symbol and timeframe before it can safely cache user-owned FileDataProvider results.

## Verification

- engine/test/dataControllerHistorical.test.js: **1 suite / 12 tests PASS** — ownership, connection selection, provider capabilities, limits, explicit unsupported date ranges, error mapping, no-store, cleanup and settings-version pinning.
- engine/test/settingsController.test.js: **1 suite / 32 tests PASS** after removing the unused HistoricalCache import/mock.
- Provider/connection regression: **3 suites / 38 tests PASS** — ConnectionRuntimeResolver, ProviderPluginRegistry and ProviderPluginContract.
- Combined: **5 suites / 82 tests PASS**.
- Provider evidence tests were stale against the current Twelve Data Verdict (observed/observed); test fixtures were corrected to test actual over-promotion (conformance-tested > observed). No provider evidence record or source capability was promoted.
- node --check passed for engine/routes/dataController.js and engine/routes/settingsController.js.
- No live provider API request, database mutation or migration was executed.
- Updated plans/GOOGLE-AI-STUDIO-ACCOUNT-MANAGEMENT-HANDOFF.txt with the exact DATA-01 query contract, unsupported date-range behavior and separation from live runtime telemetry.

## Remaining

- Google AI Studio frontend must send accountId and connectionId and use the returned meta/settingsVersion. The existing frontend may still call the old query shape; do not assume it has been updated.
- Date-range history requires a separate provider-contract extension with per-provider support and pagination semantics.
- No persistent or in-memory cache is introduced; any future cache must be tenant/connection/revision scoped.
- Real PostgreSQL connection ownership and a credential-backed provider smoke test remain pending.
