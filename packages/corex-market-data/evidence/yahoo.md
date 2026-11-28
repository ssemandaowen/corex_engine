# Provider Evidence Record — `yahoo`

**Record created / last reviewed:** 2026-11-28 / 2026-11-28  
**Contract target:** 1.0.0  
**Record owner:** TBD  
**Access scope:** public / unofficial client access  
**Plan/account used:** No Yahoo account or live endpoint accessed.  
**Official docs root:** No official public developer API reference identified for the Yahoo Finance endpoints used by community clients.  
**Official vs unofficial API:** Unofficial/community API access; CoreX uses a third-party client.

## 0. Evidence state

Historical chart access is at most `documented` through the third-party `yahoo-finance2` client documentation. This is a weak source for Yahoo service guarantees. No direct provider response fixture exists. No real-time streaming capability is declared or evidenced.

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

No observations. No Yahoo response fixture captured. `test/fixtures/yahoo/` contains no captured provider payloads yet.

## 5. Gaps and contradictions

| ID | Description | Affects claim | Resolution path | Status |
|---|---|---|---|---|
| G-01 | No official Yahoo Finance developer API contract identified | C-01 | Treat as unofficial integration; monitor endpoint/client changes | open |
| G-02 | History depth, intervals, delay, rate limits and regional availability not observed | C-01 | Capture representative requests and response metadata | open |
| G-03 | Timestamp/timezone and candle revision semantics need real fixtures | C-01 | Capture multiple symbols/intervals and compare repeated closed candles | open |
| G-04 | Terms of service and redistribution restrictions not reviewed | C-01 | Legal/owner review before production reliance | open |
| G-05 | Streaming capability is not evidenced | realtime | Do not declare realtime capability | open |

All unverified dimensions are `unknown`: subscription model, timeframe coverage, price basis, volume meaning, delay, timestamp convention, forming candle, post-close revisions, ordering, max request, history depth, rate limits, heartbeat, reconnect/resume, cancellation and sync-on-connect.

## 6. Failure behavior

No failures observed. Authentication, unknown symbol, rate limit, upstream disconnect, malformed payload, cancellation and market-closed behavior remain unknown.

## 7. Conformance tests

| ID | Test file | Fixture or live | Capability covered | Last pass |
|---|---|---|---|---|
| — | None | — | No provider conformance promotion | — |

Existing unit tests with mocked chart responses are not provider observation or fixture-backed conformance.

## 8. Verdict

| Capability | Declared state | Highest supported state | Blocker |
|---|---|---|---|
| candles / rest-range / bar-open-time | documented | documented (weak SDK source only) | real captured responses, terms review and adapter fixture tests |
| realtime | unknown | unknown | no supported stream evidence |

Reviewer sign-off: pending
