# Provider Evidence Record — `<providerId>`

One file per provider: `packages/corex-market-data/evidence/<providerId>.md`  
Captured samples: `packages/corex-market-data/test/fixtures/<providerId>/` (redacted only).

This record supports every capability in the provider declaration validated by `PROVIDER_DIMENSIONS.schema.json`. A declaration may claim only the highest state supported here.

## 0. Evidence states and promotion rules

| State | Minimum proof | Who/what can set it |
|---|---|---|
| `unknown` | Nothing yet | default |
| `documented` | Vendor documentation URL, date read and exact paraphrased claim | researcher |
| `observed` | Real provider response saved redacted in fixtures, with timestamp, plan and account type | researcher with real access |
| `conformance-tested` | Automated fixture replay or live test against the adapter and contract suite passes repeatably | test suite only |

Rules:
- Never skip a state: `unknown` → `documented` → `observed` → `conformance-tested`.
- Official API references are preferred. SDK READMEs, blog posts, changelogs and announcements are weak documented sources.
- If an observation contradicts documentation, the observation wins and the contradiction is recorded in section 5.
- Schema/profile validation is only **profile-valid**. It is not observation or conformance evidence.
- Never store tokens, keys, account numbers, passwords, authorization headers or secret-bearing URLs.
- Record the redaction method for every fixture. Do not commit raw provider payloads before redaction review.

## 1. Identity and access

| Field | Value |
|---|---|
| providerId | |
| Vendor / product | |
| Record owner | TBD |
| Record created / last reviewed | YYYY-MM-DD / YYYY-MM-DD |
| Contract version targeted | 1.0.0 |
| Access scope | public / api-key / account-bound / local-file |
| Plan or account type used for research | |
| Official docs root URL | |
| Docs version or "last updated" shown on page | |
| ToS / usage restrictions reviewed | no — URL and date required |
| Official vs unofficial API | |

## 2. Side-effect check (read-only guarantee)

| Question | Answer | Evidence ID |
|---|---|---|
| Can the same credentials place or modify orders? | unknown until verified | G-01 |
| Can a scoped/read-only credential be issued? | unknown until verified | G-02 |
| Trading methods the data adapter must never expose | order placement, modification, cancellation, account trading controls | G-03 |
| Test proving the adapter cannot reach them | pending | T-01 |

Set side-effect risk to `can-trade` unless evidence proves the credential is technically read-only. A data-only adapter surface is not proof that the underlying credential is read-only.

## 3. Claims register (documented)

Use one row per capability claim. IDs are stable within this provider record.

| ID | Capability (dataType / delivery / timeSemantics) | Claim, paraphrased | Source URL | Source type | Date read | Applies only if (plan, account type, region, infra) |
|---|---|---|---|---|---|---|
| C-01 | | | | official ref / guide / changelog / SDK README / other | | |

For every capability, explicitly record all dimensions below. Write `unknown` rather than omitting a dimension:

subscription model; timeframes; price basis; volume meaning; delay; candle timestamp convention and timezone; forming candle included; revisable after close; ordering; maximum per request; history depth; rate limits; heartbeat; reconnect and resume behavior; cancellation; sync-on-connect.

## 4. Observation log (observed)

One row per real call or stream session. Do not create rows from documentation examples.

| ID | Date/time (UTC) | Claim tested (C-xx) | Exact request (secrets redacted) | Plan / account used | Result summary | Fixture path | Redaction method | Matches claim? |
|---|---|---|---|---|---|---|---|---|
| O-01 | | | | | | | | yes / no / partly |

Minimum observations per streaming capability:
- First message after connect and time to first data.
- Heartbeat/keepalive cadence measured from a real session.
- Duplicate subscribe and unsubscribe behavior.
- At least 10 minutes of messages checked for gaps, duplicates and out-of-order data.

Minimum observations per history capability:
- First page, last page, empty range and range beyond available depth.
- Pagination boundaries checked for duplicated or missing candles.
- One closed candle fetched twice at different times and compared for revisions.

## 5. Gaps and contradictions

| ID | Description | Affects claim | Resolution path (who/what is needed) | Status |
|---|---|---|---|---|
| G-01 | | | | open |

## 6. Failure behavior (observed, not assumed)

| Scenario | How tested | Observed behavior | Evidence ID |
|---|---|---|---|
| Invalid / expired credentials | | | |
| Unknown symbol | | | |
| Rate limit exceeded | | | |
| Connection dropped mid-stream | | | |
| Partial or malformed message | | | |
| Cancellation mid-request / mid-stream | | | |
| Market closed / no data | | | |

## 7. Conformance tests (conformance-tested)

Every row must point to a real automated test file and state fixture or live execution.

| ID | Test file | Fixture or live | Capability covered | Last pass (date / commit) |
|---|---|---|---|---|
| T-01 | | | | |

## 8. Verdict

| Capability | Declared state in schema | Highest state this record supports | Blocker to next state |
|---|---|---|---|
| | unknown | unknown | |

Reviewer sign-off (name/date): __________________

