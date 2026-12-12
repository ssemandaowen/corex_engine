# CoreX Market Data Provider Plugin Contract

**Status:** Contract baseline for implementation and conformance  
**Contract version:** 1.0.0  
**Scope:** packages/corex-market-data only. No runtime wiring, connector/UI changes, database changes, dynamic module loading or credential migration in this stage.

## 1. Objective and registration boundary

CoreX consumes a stable market-data contract. Provider adapters translate vendor APIs, transports, symbols, timestamps, price components, pagination and errors into that contract. The engine and strategies must not branch on provider names or vendor payloads.

This is a trusted, explicitly registered adapter model, not arbitrary third-party package loading. Adding a provider means implementing and testing the contract, adding a reviewed manifest and explicitly registering its factory. No directory scanning, user-selected module paths, runtime require of arbitrary packages, plugin installation or remote code loading.

Market-data and execution are independent capability axes. A market-data adapter does not implicitly become a broker/execution connector.

## 2. Secret-free provider descriptor

Each trusted adapter declares static metadata:

    {
      contractVersion: "1.0.0",
      id: "vendor-id",
      version: "1.0.0",
      capabilities: {
        historical: {
          supported: true,
          intervals: ["1m", "5m", "1h", "1d"],
          maxBars: 5000,
          pagination: "cursor"
        },
        realtime: { supported: true, transport: "websocket" },
        replay: { supported: false },
        priceComponents: ["mid", "bid", "ask"]
      }
    }

Rules:
- id is stable, lowercase and unique in the trusted catalog.
- Descriptor metadata contains no credentials, account IDs, secret field names or user configuration.
- Unsupported capabilities are explicit; they are not inferred from methods existing on a class.
- Historical, real-time and replay capabilities are independent. File replay is not mislabeled as an upstream live stream.
- Transport is descriptive and internal: websocket, http-stream, polling or null.
- A provider must not advertise unsupported intervals, price components, history limits or transports.
- Unknown capability identifiers and contract versions fail validation.

## 3. Adapter lifecycle and operations

A provider factory creates an isolated adapter instance for one resolved connection/configuration snapshot. Credentials are injected by the connection resolver. Providers never read user credentials from .env, process.env, global settings or another account's state.

Required common methods:
- connect({ signal }): initialize/authenticate transport and local resources.
- getCapabilities(): return effective capabilities matching the descriptor.
- getStatus(): report connection/authentication/health without secrets.
- cleanup(): idempotently release sockets, HTTP readers, timers, listeners and file handles.

Capability-gated methods:
- Historical: fetchHistory(request, { signal }).
- Real-time: subscribe({ symbols, onTick, onHeartbeat, onError }, { signal }) returning a handle with unsubscribe().
- Replay: startReplay(request, handlers, { signal }) returning a cancellable replay handle.

An adapter that does not declare a capability is not required to implement its operation. Yahoo historical-only must not need fake streaming behavior. File replay must not claim a live vendor stream.

## 4. Canonical data contract

Historical request:
- symbol: CoreX canonical symbol, e.g. EURUSD
- interval: normalized timeframe
- from / to: optional UTC epoch milliseconds
- limit: optional positive integer
- priceComponent: mid, bid, ask or last
- includeIncomplete: explicit boolean policy

Normalized candle:
- symbol, interval, time (candle open time, UTC epoch ms)
- open, high, low, close
- volume: number or null when unavailable; never invent volume
- priceComponent and complete
- source.providerId

Normalized tick:
- symbol, time (UTC epoch ms)
- price only when its semantics are clear
- bid, ask, mid and volume (nullable)
- source.providerId

The runtime/session layer—not a provider—adds trusted connectionId, settingsVersion, runtimeId and subscription identity. Never trust these fields from an upstream vendor payload. Preserve useful provider-native metadata in a namespaced metadata field without leaking credentials.

Normalize vendor seconds, fractional-second timestamps and local exchange times at the adapter boundary. Convert explicitly to UTC. Canonicalize symbols at the adapter boundary and keep vendor symbol mappings inside the adapter.

Missing volume, bid/ask or unsupported price components remain null/unsupported. Do not manufacture values.

## 5. Transport neutrality

The contract does not require WebSocket.

| Provider shape | Internal transport | Capability |
|---|---|---|
| Twelve Data | WebSocket | Historical + realtime |
| OANDA v20 | HTTP chunked stream, newline-delimited JSON | Historical + realtime |
| Polling API | Repeated HTTP requests | Historical + realtime |
| Yahoo Finance | Historical request/response | Historical only unless a separate stream is verified |
| CSV/JSON file | Local read and optional timed replay | Historical and/or replay |

Transport details stay inside the adapter:
- WebSocket auth, subscribe/unsubscribe, heartbeat and reconnect.
- HTTP response reader, newline framing, heartbeat records, cancellation and reconnect.
- Polling cadence, rate limits, overlap de-duplication and backoff.
- File parsing, ordering, replay speed and cancellation.

HTTP chunk boundaries are not message boundaries. The parser must handle one JSON line split across multiple chunks and multiple lines in one chunk. A heartbeat is liveness metadata, not a market tick.

## 6. Error model

Map vendor errors to stable CoreX codes:
- AUTH_FAILED: credentials rejected.
- PROVIDER_KEY_MISSING: required credential absent.
- SYMBOL_NOT_FOUND / SYMBOL_UNSUPPORTED: invalid or unsupported instrument.
- INVALID_INTERVAL: unsupported timeframe.
- RATE_LIMITED: quota/rate limit.
- PROVIDER_UNAVAILABLE: transient network/upstream failure.
- CAPABILITY_UNSUPPORTED: requested operation not declared.
- DATA_INVALID: malformed, non-finite or semantically invalid data.
- CANCELLED: operation aborted.

Errors may include safe provider/request context but never API keys, bearer tokens, authorization headers or secret-bearing URLs.

## 7. Efficiency and isolation

- Reuse an upstream transport for compatible subscriptions within the same connection/session where vendor limits permit.
- Reference-count subscriptions; unsubscribe upstream only when the final consumer releases a symbol.
- Never share authenticated transports or mutable provider instances across different account connections.
- Apply provider-specific rate limits, request batching and pagination behind the adapter.
- Bound buffers/queues; expose dropped, late and duplicate counts in health metrics.
- Use AbortSignal/cancellation for fetches, streams and replay.
- Cleanup is idempotent and scoped to the adapter instance.
- Failover is never implicit; provider changes require an explicit policy and provenance boundary.

## 8. Security and provider scope

Credentials and connection settings are account-owned, versioned configuration supplied at construction/initialization. Never fall back to environment variables or global provider credentials.

Catalog registration is explicit and trusted. User configuration selects a registered provider ID; it cannot supply a module path or package name.

This is a market-data-only contract. OANDA must not be reintroduced as a live-selectable execution connector. Any OANDA implementation under this scope is data-only and independently configured.

## 9. Conformance and acceptance

Every provider must pass:
1. Descriptor schema and unique-ID validation.
2. Capability-to-method validation (no false capability claims).
3. Canonical symbol/timestamp/data normalization tests.
4. Abort/cancellation and idempotent cleanup tests.
5. Secret-redaction tests.
6. Transport framing/lifecycle tests for its declared transport.
7. Isolation tests proving one connection's subscriptions and cleanup cannot affect another.

Initial compatibility matrix:

| Adapter shape | Historical | Realtime | Replay | Transport | Expected result |
|---|---:|---:|---:|---|---|
| Twelve Data | Yes | Yes | No | WebSocket | Valid |
| OANDA v20 data adapter | Yes | Yes | No | HTTP stream | Valid |
| Yahoo Finance | Yes | No | No | None | Valid |
| File data | Yes | No | Yes | Local replay | Valid |

The package contains v1 adapters for all four data providers in this matrix. The market-data package's 15 suites / 247 tests pass as of 2026-11-29, including additional regression coverage for missing OHLCV values, weekly ranges, OANDA price-count semantics, ISO file timestamps and multi-symbol file filtering. These are CoreX adapter tests, not live-provider conformance: OANDA, Twelve Data and Yahoo remain documented-only, while File capabilities remain unknown pending reviewed fixture-backed evidence.

## 10. Evidence-gated declarations

Every capability declaration must include an evidence state and reference its provider record:

- Schema: `PROVIDER_DIMENSIONS.schema.json` — the evidence-backed capability declaration (provider + capability dimensions + state).
- One human-reviewed record per provider: `evidence/<providerId>.md`.
- Redacted captured samples: `test/fixtures/<providerId>/`.
- The runtime plugin descriptor in this contract remains the adapter's operational interface/capability handshake. It is not itself evidence. Before a capability is advertised or selected, the trusted catalog must bind its provider ID and capability ID to the corresponding evidence-backed declaration and enforce the record's Verdict ceiling. Do not infer evidence from the runtime descriptor or from method presence.

The only valid states are `unknown`, `documented`, `observed`, and `conformance-tested`, in that order. A declaration must never exceed the highest state in the corresponding capability's Verdict row.

Promotion requirements:
- `documented`: source URL, source type, date read, exact paraphrased claim and applicability constraints.
- `observed`: real response/session, redacted fixture, UTC timestamp, plan/account type, exact redacted request and redaction method.
- `conformance-tested`: a repeatable automated test of the actual adapter against the fixture or a controlled live provider.
- Synthetic profiles, schema validation and mocked responses do not constitute observed or conformance-tested evidence.

The evidence catalog loader parses the controlled Verdict table in each provider Markdown record. It rejects missing or mismatched headings, missing/malformed tables, duplicate capability rows, invalid states, and a declared state above the record's supported ceiling. Provider records are discovered from `evidence/*.md`; the five initial provider records remain required baseline records, while additional providers can be added by supplying a matching evidence record.

`PROVIDER_DIMENSIONS.schema.json` is the normative shape for complete, dimensioned provider capability declarations. This implementation slice does not yet load provider-specific declaration instances or run a full JSON Schema validator; the v1 registry currently gates operational descriptor capabilities against the reviewed Markdown Verdict rows. Do not treat dimension completeness as validated until declaration instances and schema validation are added.

`validateTrustedProviderPluginCatalog(descriptors)` binds every supported historical, realtime and replay capability to an exact Verdict row in that provider's record. Each capability must supply `evidenceCapability`, `evidence.state` and `evidence.recordRef`. The declared capability state cannot exceed either the Verdict row's current declared state or its highest supported state.

`ProviderPluginRegistry` is the authoritative registration/construction path for account-owned PAPER/LIVE runtime providers. It rejects unsupported or unbound declarations at registration, freezes accepted descriptors, and validates each constructed adapter against its descriptor before returning it. A nonconforming instance is cleaned up and rejected. `DataProviderFactory` remains isolated as a compatibility service for historical/backtest callers; MarketFeed and RuntimeLifecycle do not use its process-wide active-provider path.

The parser enforces the controlled Markdown structure but does not cryptographically authenticate reviewer sign-off or prove that a cited external source is truthful. Record integrity, redaction review and sequential promotion remain repository review/test responsibilities. `validateEvidenceStatePromotion(declaredState, recordSupportedState)` remains available as a small standalone rank gate.

Twelve Data is implemented as a provider-owned module set: `src/providers/TwelveDataProvider.js` owns the CoreX contract and symbol boundary; `src/providers/twelvedata/TwelveDataTransport.js` composes dedicated `TwelveDataRestClient.js` and `TwelveDataWebSocketClient.js` instances; `symbolFormat.js` owns wire-symbol conversion. Every account connection constructs an isolated instance with injected credentials. REST requests pass AbortSignal through Axios. The WebSocket client owns its socket, heartbeat, subscription deltas and reconnect timer; it does not read global configuration or fall back to REST polling. The provider does not open a socket until its first runtime symbol is registered. Tests cover REST cancellation, socket message normalization, subscription deltas and cleanup. These local tests do not replace a real-session reconnect/soak verification.

Yahoo Finance and File Data now also have v1 wrappers in `src/providers/YahooFinancePlugin.js` and `src/providers/FileDataPlugin.js`; both register through the same evidence gate. Yahoo declares historical-only support, maps canonical FX/crypto symbols to Yahoo ticker syntax, supports a trusted per-connection `symbolMapJson`, and preserves FX volume as unknown. A narrow public sample for AAPL, BTC/USD and EUR/USD is now observed in `test/fixtures/yahoo/live-history-sample.json`; broader terms/history/rate-limit conformance remains open. File declares history and local replay; it validates OHLC, preserves missing volume, tags replay ticks with source identity, and supports AbortSignal cancellation. File paths are dataset-owned, not account connector config.

OANDA now has a data-only v1 adapter in `src/providers/OandaPlugin.js`. It implements REST midpoint candles, account-scoped HTTP newline-delimited pricing stream parsing, canonical FX symbol mapping, cancellation propagation, source identity, heartbeat watchdog, capped exponential reconnect/backoff, subscription replacement and cleanup. Its credentials are injected per instance (`token`, `accountId`, `environment`); no trading endpoint or execution method is exposed. Mocked transport tests prove CoreX request/normalization/framing/reconnect behavior only. No OANDA account was accessed, so the evidence state remains `documented`; actual provider framing, entitlement and live reconnect behavior remain unobserved. The descriptor explicitly retains `sideEffectRisk: can-trade` because the token's read-only scope is not proven.

Side-effect risk is independent of data capability. If the same credential can trade and read-only scope is not proven, treat it as `can-trade`. A data-only adapter must still expose no execution methods.

## 11. Runtime selection and source ownership

RuntimeLifecycle now accepts an explicit dataConnectionId for PAPER/LIVE startup. It resolves that exact connection through ConnectionRuntimeResolver with purpose=data, validates the selected provider through the package-owned ProviderPluginRegistry, and constructs a runtime-owned adapter using the resolved config and decrypted credentials. Credentials are passed only to the adapter constructor; the runtime registry stores the secret-free connection snapshot (connectionId, settingsVersion, manifest version, normalized config and config hash).

Historical warmup uses the selected account-owned adapter. MarketFeed requires an explicit runtime provider instance, owns its subscription and cleanup, and routes provider ticks only to the runtime whose dataProviderSourceId matches the tick's providerSourceId. Twelve Data, OANDA and File replay adapters attach that source identity to ticks. There is no MarketFeed global-provider fallback; PAPER/LIVE runtimes without a pinned provider fail closed.

Runtime desired-state persistence now stores `data_connection_id`, `data_connection_settings_version` and an explicit `PINNED` / `LEGACY` / `UNRESOLVED` mode. Migration `036_connection_settings_versions_and_runtime_pins.sql` was applied on 2026-11-29; immutable encrypted settings revisions are stored in `connection_settings_versions`. `ConnectionRuntimeResolver` retrieves the exact historical revision for a pinned runtime instead of silently substituting the latest edit.

Important boundaries still open:
- DB-backed save/restore and process-restart recovery are not yet proven. Existing rows defaulted to `UNRESOLVED`; 3 active rows remain in that state until deliberately restarted and classified. The existing Twelve Data connection currently has plaintext credentials and no encryption key is configured, so no safe immutable revision was backfilled. New saves fail closed until the owner configures the key and rotates the credential.
- Provider instances are currently runtime-owned rather than reference-counted/shared by connection version. This is safe isolation but may open duplicate transports when multiple runtimes use the same connection; a connection-keyed provider pool is a later scalability step.
- The runtime start API accepts dataConnectionId, but frontend selection has not been implemented; clients must supply the ID explicitly to use the v1 path.
- Only providers whose v1 descriptor advertises realtime are accepted for PAPER/LIVE runtime feeds. Yahoo history-only and File replay-only adapters are not valid live tick sources. Account connector schemas originate from trusted provider contributions in `src/ProviderConnectorSchemas.js` and are registered by `engine/services/connectorSettingsService.js`; future plugin registrations are forwarded into the live account registry. Yahoo contributes optional non-secret `symbolMapJson`; File is dataset-owned, and OANDA remains excluded until read-only token scope is proven. `corex-accounts` no longer hard-codes the data-provider list.
- `ProviderPluginRegistry` automatically registers a manifest for a new evidence-backed plugin. A plugin marked `sideEffectRisk: can-trade` cannot contribute an account schema without verified read-only scope.
- `DataProviderFactory` remains as a compatibility API, but no PAPER/LIVE runtime warmup or subscription path uses it. The audited `CoreXEngine.warmupStrategy()` helper still references it but has no production caller; retiring that test-only helper is separate cleanup.

## 12. Remaining non-goals

- No additional database migration beyond the applied 036 runtime connection-pin and immutable settings-version migration.
- No frontend connection picker or UI changes.
- No .env edits.
- No automatic provider failover.
- No arbitrary/dynamic plugin loading.
- No claim of full live provider conformance: Yahoo has only a narrow observed public sample; Twelve Data and OANDA have not been live-verified; File fixtures do not prove user-owned dataset lifecycle.
