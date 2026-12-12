# Provider Evidence Record — `twelvedata`

**Record created / last reviewed:** 2026-11-28 / 2026-11-28  
**Contract target:** 1.0.0  
**Record owner:** TBD  
**Access scope:** api-key  
**Plan/account used:** Credential-backed API-key account; subscription tier not confirmed. No account identifier or key is retained.
**Official docs root:** https://twelvedata.com/docs  
**Official vs unofficial API:** Official REST and WebSocket API documentation.

## 0. Evidence state

Historical candles and WebSocket prices are now `observed` from a real API-key account on 2026-11-29. Five EUR/USD hourly values and one live EUR/USD price event were captured in `test/fixtures/twelvedata/live-observation.json`. The subscription tier was not established. This is observation evidence, not conformance-tested evidence.

## 1. Identity and access

| Field | Value |
|---|---|
| providerId | twelvedata |
| Vendor / product | Twelve Data API |
| Record owner | TBD |
| Record created / last reviewed | 2026-11-28 / 2026-11-28 |
| Contract version targeted | 1.0.0 |
| Access scope | api-key |
| Plan or account type used | Credential-backed API-key account; plan tier not confirmed |
| Official docs root | https://twelvedata.com/docs |
| Docs version / last updated | Not identified in retrieved API reference |
| ToS / usage restrictions reviewed | no — pending review |
| Official vs unofficial API | Official |

## 2. Side-effect check

| Question | Answer | Evidence ID |
|---|---|---|
| Same credentials can place/modify orders? | No trading/order endpoints were identified in the reviewed market-data API reference; this does not prove account-wide credential scope | G-01 |
| Scoped/read-only credential available? | unknown | G-02 |
| Data adapter trading methods | Must expose none | G-03 |
| Test proving adapter cannot reach trading methods | pending adapter conformance | T-01 |

**Risk:** unknown pending confirmation of credential scope and ToS. Do not label credential read-only merely because this adapter is data-only.

## 3. Claims register

| ID | Capability | Claim, paraphrased | Source URL | Source type | Date read | Applies only if |
|---|---|---|---|---|---|---|
| C-01 | candles / rest-range / bar-open-time | `/time_series` returns OHLC time-series values; outputsize supports 1–5000 values; timezone can be selected, and datetime is documented as the bar-open time. | https://api.twelvedata.com/doc/swagger/openapi.json | official API reference | 2026-11-28 | Availability, intervals and quotas may vary by plan and instrument |
| C-02 | quotes / websocket / event-time | Official docs expose a WebSocket endpoint for real-time price subscriptions. Exact plan entitlements, message cadence, heartbeat, resume and duplicate-subscribe behavior require recheck/observation. | https://twelvedata.com/docs#websocket | official API reference | 2026-11-28 | Plan, symbol entitlement and WebSocket limits apply |

## 4. Observation log

O-01 (2026-11-29): `/time_series` request for EUR/USD, `1h`, `outputsize=5` returned HTTP 200 and five values. A WebSocket session opened, subscribed to EUR/USD and delivered a real `price` event. Redacted response and first price event are retained in `test/fixtures/twelvedata/live-observation.json`. Key and secret-bearing URL removed; subscription tier not confirmed. The stream observation was brief and does not satisfy the 10-minute soak requirement.

## 5. Gaps and contradictions

| ID | Description | Affects claim | Resolution path | Status |
|---|---|---|---|---|
| G-01 | Credential-level read-only scope not proven | C-01, C-02 | Review current auth/ToS documentation and verify account/key permissions | open |
| G-02 | Plan-specific symbols, intervals, delay and request credits not established for the CoreX account | C-01, C-02 | Record actual plan and test eligible symbols | open |
| G-03 | WebSocket heartbeat, reconnect/resume, duplicate subscribe, unsubscribe and sync-on-connect behavior not observed | C-02 | Capture 10+ minute redacted session | open |
| G-04 | Candle forming/revision behavior, empty ranges, pagination seams and history depth not observed | C-01 | Capture first/last/empty/deep ranges and repeat a closed candle | open |
| G-05 | ToS/redistribution restrictions not reviewed | all | Legal/owner review of current terms | open |

All unverified dimensions: subscription model details, supported timeframes by plan, price basis, volume meaning per asset class, delay, forming-candle inclusion, post-close revisions, ordering guarantees, rate limits, heartbeat cadence, reconnect/resume, cancellation and sync-on-connect are `unknown`.

## 6. Failure behavior

No failures have been observed. Invalid credentials, unknown symbol, quota exceeded, disconnect, malformed payload, cancellation and market-closed behavior remain `unknown`.

## 7. Conformance tests

| ID | Test file | Fixture or live | Capability covered | Last pass |
|---|---|---|---|---|
| — | None | — | No provider conformance promotion | — |

The synthetic provider-profile tests do not count as Twelve Data conformance tests.

## 8. Verdict

| Capability | Declared state | Highest supported state | Blocker |
|---|---|---|---|
| candles / rest-range / bar-open-time | observed | observed | fixture-backed automated adapter replay and broader history/revision checks |
| quotes / websocket / event-time | observed | observed | 10+ minute stream soak, reconnect/unsubscribe checks and fixture-backed automated adapter replay |

Reviewer sign-off: pending
