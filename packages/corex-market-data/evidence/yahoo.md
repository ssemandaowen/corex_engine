# Provider Evidence Record — `yahoo`

**Record created / last reviewed:** 2026-11-28 / 2026-11-29
**Contract target:** 1.0.0  
**Record owner:** TBD  
**Access scope:** public / unofficial client access  
**Plan/account used:** Public unauthenticated chart requests; no Yahoo account or API key. Live observation captured 2026-11-29.
**Official docs root:** No official public developer API reference identified for the Yahoo Finance endpoints used by community clients.  
**Official vs unofficial API:** Unofficial/community API access; CoreX uses a third-party client.

## 0. Evidence state

Historical chart access is now `observed` for a narrow public unauthenticated sample: AAPL, BTC/USD and EUR/USD daily bars were fetched on 2026-11-29 and normalized into `test/fixtures/yahoo/live-history-sample.json`. The fixture contains normalized adapter output, not a raw HTTP payload. This does not establish Yahoo service guarantees, terms, history depth, regional coverage or rate limits. No real-time streaming capability is declared or evidenced.

## 1. Identity and access

| Field | Value |
|---|---|
| providerId | yahoo |
| Vendor / product | Yahoo Finance data endpoints via yahoo-finance2 |
| Record owner | TBD |
| Record created / last reviewed | 2026-11-28 / 2026-11-28 |
| Contract version targeted | 1.0.0 |
| Access scope | public / unofficial client access |
| Plan or account type used | none |
| Official docs root | none identified |
| Docs version / last updated | third-party client version must be pinned by implementation |
| ToS / usage restrictions reviewed | no — mandatory review before production use |
| Official vs unofficial API | Unofficial |

## 2. Side-effect check

| Question | Answer | Evidence ID |
|---|---|---|
| Same credentials can place/modify orders? | No trading API is part of the Yahoo Finance chart client surface reviewed; this does not establish Yahoo account credential scope | G-01 |
| Scoped/read-only credential available? | Not applicable to current unauthenticated client path; confirm if auth is added | G-02 |
| Trading methods the adapter must never expose | Any order or account mutation methods | G-03 |
| Test proving adapter cannot reach them | pending adapter conformance | T-01 |

**Risk:** read-only data surface, but ToS and upstream endpoint stability remain unverified. Do not treat this as a vendor-guaranteed API.

## 3. Claims register

| ID | Capability | Claim, paraphrased | Source URL | Source type | Date read | Applies only if |
|---|---|---|---|---|---|---|
| C-01 | candles / rest-range / bar-open-time | The CoreX integration uses a community-maintained Yahoo Finance client to retrieve historical chart data. No official Yahoo public API guarantee is asserted. | https://github.com/gadicc/yahoo-finance2 | SDK README (weak) | 2026-11-28 | Depends on upstream endpoint behavior, symbol, region and throttling |

## 4. Observation log

O-01 (2026-11-29): public unauthenticated `1d`, `outputsize=5` requests returned 3 valid AAPL bars, 4 valid BTC/USD bars and 4 valid EUR/USD bars in the live smoke. Two normalized bars per symbol are retained in `test/fixtures/yahoo/live-history-sample.json`. A raw BTC/USD chart response included a zero-OHLC row; the adapter filtered it. Yahoo's EUR/USD chart returned zero volume placeholders; the adapter preserves FX volume as `null` rather than reporting zero traded volume. Live requests are observations only, not a conformance promotion. Canonical CoreX symbols are mapped to Yahoo ticker syntax (`BTCUSD` → `BTC-USD`, `EURUSD` → `EURUSD=X`); trusted per-connection `symbolMapJson` supports additional non-secret aliases.

## 5. Gaps and contradictions

| ID | Description | Affects claim | Resolution path | Status |
|---|---|---|---|---|
| G-01 | No official Yahoo Finance developer API contract identified | C-01 | Treat as unofficial integration; monitor endpoint/client changes | open |
| G-02 | Only a small `1d` sample across three symbols is observed; history depth, other intervals, delay, rate limits and regional availability remain unknown | C-01 | Capture representative requests and response metadata across more intervals/regions | open |
| G-03 | Timestamp/timezone and candle revision semantics need real fixtures | C-01 | Capture multiple symbols/intervals and compare repeated closed candles | open |
| G-04 | Terms of service and redistribution restrictions not reviewed | C-01 | Legal/owner review before production reliance | open |
| G-05 | Streaming capability is not evidenced | realtime | Do not declare realtime capability | open |

Remaining unknown dimensions: subscription model, broad timeframe coverage, delay, timestamp/timezone and bar-open semantics, forming-candle behavior, post-close revisions, ordering guarantees, max request, history depth, rate limits, heartbeat, reconnect/resume and sync-on-connect. FX volume is explicitly treated as unavailable by the adapter.

## 6. Failure behavior

The live sample exposed a zero-OHLC BTC/USD row and zero-valued FX volume placeholders; the adapter filters invalid OHLC and converts FX volume to `null`. Authentication, rate limit, upstream disconnect, malformed payload, cancellation and market-closed behavior remain only partially covered by mocked tests.

## 7. Conformance tests

| ID | Test file | Fixture or live | Capability covered | Last pass |
|---|---|---|---|---|
| YAHOO-OBS-01 | `test/YahooFinanceProvider.test.js` | normalized live fixture | AAPL, BTC/USD and EUR/USD daily OHLC normalization, symbol mapping, FX unknown-volume semantics | 2026-11-29 |
| YAHOO-UNIT-01 | `test/YahooFinanceProvider.test.js` | mocked yahoo-finance2 | AbortSignal, invalid rows, interval/limit errors, 404/429/network errors | 2026-11-29 |

Existing unit tests with mocked chart responses are not provider observation or fixture-backed conformance.

## 8. Verdict

| Capability | Declared state | Highest supported state | Blocker |
|---|---|---|---|
| candles / rest-range / bar-open-time | observed | observed (narrow public sample) | raw response fixture, broader intervals/history, terms review and repeat-close behavior |
| realtime | unknown | unknown | no supported stream evidence |

Reviewer sign-off: pending
