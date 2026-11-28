# Provider Evidence Record — `oanda`

**Record created / last reviewed:** 2026-11-28 / 2026-11-28  
**Contract target:** 1.0.0  
**Record owner:** TBD  
**Access scope:** account-bound  
**Plan/account used:** No practice or live account used; official documentation only.  
**Official docs root:** https://developer.oanda.com/rest-live-v20/  
**Official vs unofficial API:** Official OANDA v20 REST and streaming API.

## 0. Evidence state

Historical candles and live pricing stream are `documented` only. A CoreX data-only adapter now exists and has mocked transport-boundary tests, but no OANDA account was accessed and no provider response fixture was captured. These tests are not provider observations or conformance evidence.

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
| Scoped/read-only credential available? | unknown; not established by reviewed docs | G-02 |
| Data adapter trading methods | Must expose none: create/replace/cancel orders, close trades/positions, account changes | G-03 |
| Test proving adapter cannot reach trading methods | pending | T-01 |

**Risk:** `can-trade` until a technically read-only credential scope is proven. The data adapter must use an allowlisted data-only HTTP client surface.

## 3. Claims register

| ID | Capability | Claim, paraphrased | Source URL | Source type | Date read | Applies only if |
|---|---|---|---|---|---|---|
| C-01 | candles / rest-range / bar-open-time | OANDA exposes instrument candle history with price component, granularity, count (maximum 5000), time range, smoothing, includeFirst, and daily/weekly alignment parameters. Returned candle times are represented in UTC; daily alignment uses a configurable timezone. | https://developer.oanda.com/rest-live-v20/pricing-ep/ | official API reference | 2026-11-28 | Valid account/token; instrument and granularity supported |
| C-02 | quotes / http-stream / event-time | Pricing stream is a long-lived chunked HTTP response. Each JSON object is serialized as one newline-delimited record; price records and heartbeat records are sent, with documented heartbeat every 5 seconds. | https://developer.oanda.com/rest-live-v20/pricing-ep/ | official API reference | 2026-11-28 | Practice/live host must match account environment; valid account/token |
| C-03 | environment / connection-config | Official docs list distinct practice and live streaming base URLs. | https://developer.oanda.com/rest-live-v20/development-guide/ | official development guide | 2026-11-28 | Practice uses fxpractice host; live uses fxtrade host |

## 4. Observation log

No observations. No account ID, token or live/practice API call was used. `test/fixtures/oanda/` contains no captured provider payloads yet.

## 5. Gaps and contradictions

| ID | Description | Affects claim | Resolution path | Status |
|---|---|---|---|---|
| G-01 | Confirm credential scope and whether token can be constrained to data-only access | C-01, C-02 | Security review of token model; use can-trade risk until proven | open |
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
| OANDA-UNIT-01 | `test/OandaPlugin.test.js` | mocked transport | candle mapping, cancellation propagation, split-chunk NDJSON framing, heartbeat handling, stream subscription replacement, cleanup | 2026-11-28 |

The synthetic HTTP-stream profile test does not count as OANDA conformance.

## 8. Verdict

| Capability | Declared state | Highest supported state | Blocker |
|---|---|---|---|
| candles / rest-range / bar-open-time | documented | documented | real practice-account observations, redacted fixtures and adapter fixture replay |
| quotes / http-stream / event-time | documented | documented | measured stream session, redacted fixtures and adapter fixture replay |
| environment / connection-config | documented | documented | validate against actual practice/live connection setup |

Reviewer sign-off: pending
