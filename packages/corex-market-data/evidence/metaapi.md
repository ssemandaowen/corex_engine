# Provider Evidence Record — `metaapi`

**Record created / last reviewed:** 2026-11-28 / 2026-11-28  
**Contract target:** 1.0.0  
**Record owner:** TBD  
**Access scope:** account-bound  
**Plan/account used:** No MetaApi account or MT demo account used; official documentation only.  
**Official docs root:** https://metaapi.cloud/docs/client/  
**Official vs unofficial API:** Official MetaApi Cloud API. SDKs are clients for the official service.

## 0. Evidence state

MetaApi market-data historical candles/ticks and streaming subscriptions have official documentation claims and are `documented` only. No account synchronization or real stream/history response was observed. No fixtures exist. MetaApi is also a trading-capable platform; do not treat its data capability as a read-only security boundary.

## 1. Identity and access

| Field | Value |
|---|---|
| providerId | metaapi |
| Vendor / product | MetaApi Cloud API for MetaTrader 4/5 |
| Record owner | TBD |
| Record created / last reviewed | 2026-11-28 / 2026-11-28 |
| Contract version targeted | 1.0.0 |
| Access scope | account-bound |
| Plan/account type used | none; docs-only research |
| Official docs root | https://metaapi.cloud/docs/client/ |
| Docs version / last updated | Not identified in retrieved reference |
| ToS / usage restrictions reviewed | no — pending |
| Official vs unofficial API | Official API |

## 2. Side-effect check

| Question | Answer | Evidence ID |
|---|---|---|
| Same credentials can place/modify orders? | Yes, MetaApi exposes trading operations and account-management controls under its authenticated platform API | G-01 |
| Scoped/read-only credential possible? | Investor/read-only MT account credentials are recommended for monitoring use cases; exact support and restrictions must be verified per MT4/MT5 account and deployment | G-02 |
| Trading methods adapter must never expose | create/modify/close orders and positions; account trading permission changes | G-03 |
| Test proving data adapter cannot reach them | pending | T-01 |

**Risk:** `can-trade`. The market-data adapter must use an allowlisted data-only API surface and must never expose MetaApi trade APIs. A separate investor password/read-only account is preferred, but it must be verified for the actual account.

## 3. Claims register

| ID | Capability | Claim, paraphrased | Source URL | Source type | Date read | Applies only if |
|---|---|---|---|---|---|---|
| C-01 | candles / rest-paginated / bar-open-time | Historical candles can be retrieved for a symbol/timeframe from a MetaTrader account. MT5 supports more granular timeframes than MT4; maximum request limit is 1000 candles and startTime loads backwards. | https://metaapi.cloud/docs/client/restApi/api/retrieveMarketData/readHistoricalCandles/ | official API reference | 2026-11-28 | Account must be added/provisioned; broker must define symbol; MT4/MT5 differ |
| C-02 | ticks / rest-paginated / event-time | Historical ticks can be retrieved with startTime, offset and limit up to 1000. The documented endpoint does not support MT4 accounts. | https://metaapi.cloud/docs/client/restApi/api/retrieveMarketData/readHistoricalTicks/ | official API reference | 2026-11-28 | MT5 account only; account provisioned and symbol available |
| C-03 | quotes / websocket / event-time | MetaApi SDK/RPC supports subscribing to market data for a symbol. Subscription/unsubscription are distinct RPC operations. | https://metaapi.cloud/docs/client/rateLimiting/ | official API reference | 2026-11-28 | Account connection and symbol subscription required; exact message set/plan constraints need observation |
| C-04 | account-readonly / connection-config / unknown | Official manager APIs expose controls to set MT4/MT5 account readonly/trading-enabled state. This is account-level configuration, not proof that a MetaApi token itself is read-only. | https://metaapi.cloud/docs/manager/restApi/mt5/setAccountReadonly/ | official API reference | 2026-11-28 | Account type and manager permissions apply |

## 4. Observation log

No observations. No MetaApi token, account ID or MT account credentials were used. `test/fixtures/metaapi/` contains no captured provider payloads yet.

## 5. Gaps and contradictions

| ID | Description | Affects claim | Resolution path | Status |
|---|---|---|---|---|
| G-01 | Verify exact token permission model and whether token can invoke trading methods | all | Security review and isolated test account | open |
| G-02 | Confirm read-only investor credentials and account readonly behavior for MT4 and MT5 separately | C-04 | Provision test accounts and inspect official current docs | open |
| G-03 | Price basis and broker-specific candle/tick semantics not fully established | C-01, C-02, C-03 | Capture account-specific fixtures and compare with broker terminal | open |
| G-04 | Candle timestamp, brokerTime, volume/tickVolume meaning and timezone need observation | C-01 | Capture MT4/MT5 responses and preserve both UTC and brokerTime | open |
| G-05 | Streaming heartbeat, first quote latency, synchronization, duplicate subscribe, unsubscribe, reconnect/resume and gaps not observed | C-03 | Run 10+ minute MT4/MT5 stream sessions and record metrics | open |
| G-06 | Historical depth, rate limits and request timeout behavior vary by account/infra and need observation | C-01, C-02 | Test first/last/empty/deep ranges under a recorded plan | open |
| G-07 | ToS and market-data redistribution restrictions not reviewed | all | Review current MetaApi terms | open |

## 6. Failure behavior

No failures observed. Invalid token, account not provisioned, unsupported symbol, rate limiting, stream disconnect, malformed message, cancellation and market-closed behavior remain unknown.

## 7. Conformance tests

| ID | Test file | Fixture or live | Capability covered | Last pass |
|---|---|---|---|---|
| — | None | — | No provider conformance promotion | — |

## 8. Verdict

| Capability | Declared state | Highest supported state | Blocker |
|---|---|---|---|
| candles / rest-paginated / bar-open-time | documented | documented | real MT4/MT5 account observation and adapter tests |
| ticks / rest-paginated / event-time | documented | documented | MT5-only fixture-backed adapter tests |
| quotes / websocket / event-time | documented | documented | observed stream session and adapter conformance |
| account-readonly / connection-config / unknown | documented | documented | verify permission effects and credential restrictions |

Reviewer sign-off: pending
