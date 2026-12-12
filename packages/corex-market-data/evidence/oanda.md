# Provider Evidence Record — `oanda`

**Record created / last reviewed:** 2026-11-28 / 2026-11-28  
**Contract target:** 1.0.0  
**Record owner:** TBD  
**Access scope:** account-bound  
**Plan/account used:** OANDA practice account; account identifiers and token omitted.
**Official docs root:** https://developer.oanda.com/rest-live-v20/  
**Official vs unofficial API:** Official OANDA v20 REST and streaming API.

## 0. Evidence state

Historical candles and live pricing stream are now `observed` against an OANDA practice account on 2026-11-29. Five EUR/USD hourly candles were returned and the pricing stream delivered a price record plus heartbeat. Redacted samples are retained in `test/fixtures/oanda/live-observation.json`. The token is treated as trading-capable; only GET/read-only calls were made. This is observation evidence, not conformance-tested evidence.

## 1. Identity and access

| Field | Value |
|---|---|
| providerId | oanda |
| Vendor / product | OANDA v20 REST / Pricing Stream |
| Record owner | TBD |
| Record created / last reviewed | 2026-11-28 / 2026-11-28 |
| Contract version targeted | 1.0.0 |
| Access scope | account-bound |
| Plan or account type used | none; docs-only research |
| Official docs root | https://developer.oanda.com/rest-live-v20/ |
| Docs version / last updated | Not identified in retrieved reference |
| ToS / usage restrictions reviewed | no — pending |
| Official vs unofficial API | Official |

## 2. Side-effect check

| Question | Answer | Evidence ID |
|---|---|---|
| Same credentials can place/modify orders? | Treat as yes until proven otherwise: OANDA v20 includes trading endpoints under the same API authentication model | G-01 |
| Scoped/read-only credential available? | no read-only scope documented in the official API comparison; the same v20 API exposes order/trade operations | G-02 |
| Data adapter trading methods | Must expose none: create/replace/cancel orders, close trades/positions, account changes | G-03 |
| Test proving adapter cannot reach trading methods | pending | T-01 |

**Risk:** `can-trade` until a technically read-only credential scope is proven. The data adapter must use an allowlisted data-only HTTP client surface.

## 3. Claims register

| ID | Capability | Claim, paraphrased | Source URL | Source type | Date read | Applies only if |
|---|---|---|---|---|---|---|
| C-01 | candles / rest-range / bar-open-time | OANDA exposes instrument candle history with price component, granularity, count (maximum 5000), time range, smoothing, includeFirst, and daily/weekly alignment parameters. Returned candle times are represented in UTC; daily alignment uses a configurable timezone. | https://developer.oanda.com/rest-live-v20/pricing-ep/ | official API reference | 2026-11-28 | Valid account/token; instrument and granularity supported |
| C-02 | quotes / http-stream / event-time | Pricing stream is a long-lived chunked HTTP response. Each JSON object is serialized as one newline-delimited record; price records and heartbeat records are sent, with documented heartbeat every 5 seconds. | https://developer.oanda.com/rest-live-v20/pricing-ep/ | official API reference | 2026-11-28 | Practice/live host must match account environment; valid account/token |
| C-03 | environment / connection-config | Official docs list distinct practice and live streaming base URLs. | https://developer.oanda.com/rest-live-v20/development-guide/ | official development guide | 2026-11-28 | Practice uses fxpractice host; live uses fxtrade host |
| C-04 | credential-scope / side-effect-risk | The v20 introduction describes generating a personal access token for REST v20 access; the same API documentation exposes both market-data and order/trade endpoints. The API comparison does not document read-only access for v20. Treat the token as trading-capable unless OANDA confirms a constrained scope in writing. | https://developer.oanda.com/rest-live-v20/introduction/ ; https://developer.oanda.com/rest-live-v20/api-comparison/ | official API docs | 2026-11-29 | Current OANDA v20 token model and account division |

## 4. Observation log

O-01 (2026-11-29): practice authentication (`GET /v3/accounts`) returned HTTP 200 and two accounts; EUR_USD H1 midpoint history returned HTTP 200 and five complete candles. O-02: pricing stream returned HTTP 200 and delivered one PRICE record plus one HEARTBEAT during a 12-second smoke session. Redacted representative samples are retained in `test/fixtures/oanda/live-observation.json`. Bearer token and account IDs were not stored. No trading endpoints were called.

## 5. Gaps and contradictions

| ID | Description | Affects claim | Resolution path | Status |
|---|---|---|---|---|
| G-01 | Obtain explicit confirmation whether a v20 token can be constrained to data-only access; no such scope is documented in the official API comparison | C-01, C-02, C-04 | Keep can-trade risk and withhold account connector; only enable after verified read-only credential scope or explicit user risk approval | open |
| G-02 | Candle price component semantics, volume meaning and forming/revision behavior not fully characterized | C-01 | Capture M/B/A candle requests and compare completed/forming candles | open |
| G-03 | Rate limits, historical depth and actual plan/account restrictions not measured | C-01, C-02 | Observe using a practice account and record plan/account type | open |
| G-04 | Stream snapshot-on-connect, duplicate subscription, unsubscribe, reconnect/resume and cancellation not observed | C-02 | Capture 10+ minute stream and controlled disconnect tests | open |
| G-05 | Instrument mapping between CoreX symbols and OANDA instrument names not observed | C-01, C-02 | Build and test explicit mapping table from instrument metadata | open |
| G-06 | ToS and market-data redistribution restrictions not reviewed | all | Review current OANDA terms | open |

Unknown dimensions include price-basis defaults, volume meaning, delay, forming candle inclusion, candle revision behavior, ordering guarantees, rate limits, history depth and reconnect/resume guarantees. Documentation states heartbeat cadence, but this has not been measured.

## 6. Failure behavior

No failures observed. 400/401/404/405 are documented response classes for relevant endpoints, but adapter-level mappings and actual behavior remain untested. Rate limit, disconnect, malformed stream, cancellation and market-closed behavior remain unknown.

## 7. Conformance tests

| ID | Test file | Fixture or live | Capability covered | Last pass |
|---|---|---|---|---|
| OANDA-UNIT-01 | `test/OandaPlugin.test.js` | mocked transport | candle mapping, cancellation propagation, split-chunk NDJSON framing, midpoint validation, stream subscription replacement, heartbeat watchdog, reconnect/backoff and cleanup | 2026-11-29 |

The synthetic HTTP-stream profile test does not count as OANDA conformance.

## 8. Verdict

| Capability | Declared state | Highest supported state | Blocker |
|---|---|---|---|
| candles / rest-range / bar-open-time | observed | observed | fixture-backed automated adapter replay, deeper history and repeat-close checks |
| quotes / http-stream / event-time | observed | observed | 10+ minute soak, reconnect/resume checks and fixture-backed automated adapter replay |
| environment / connection-config | documented | documented | validate against actual practice/live connection setup |

Reviewer sign-off: pending
