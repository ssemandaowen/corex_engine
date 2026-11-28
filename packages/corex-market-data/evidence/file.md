# Provider Evidence Record — `file`

**Record created / last reviewed:** 2026-11-28 / 2026-11-28  
**Contract target:** 1.0.0  
**Record owner:** TBD  
**Access scope:** local-file  
**Plan/account used:** Not applicable; local dataset provider.

## 0. Evidence state

The local-file adapter is a CoreX-owned implementation, not a vendor API. A v1 wrapper now delegates to the existing file provider and has mocked delegation tests. Its behavior must still be evidenced using versioned fixture files and automated tests. Until those fixtures are captured and replayed through the actual adapter, capabilities remain `unknown`. The wrapper/profile tests are not file-adapter conformance.

## 1. Identity and access

| Field | Value |
|---|---|
| providerId | file |
| Vendor / product | CoreX local file data adapter |
| Record owner | TBD |
| Record created / last reviewed | 2026-11-28 / 2026-11-28 |
| Contract version targeted | 1.0.0 |
| Access scope | local-file |
| Plan/account type used | not applicable |
| Official docs root | not applicable |
| Docs version / last updated | CoreX adapter revision to be recorded after migration |
| ToS / usage restrictions reviewed | dataset-specific; pending |
| Official vs unofficial API | Not an external API |

## 2. Side-effect check

| Question | Answer | Evidence ID |
|---|---|---|
| Same credentials can place/modify orders? | No credentials or trading API are inherent to the file adapter | G-01 |
| Scoped/read-only credential possible? | Not applicable | G-02 |
| Trading methods adapter must never expose | All broker/execution methods | G-03 |
| Test proving adapter cannot reach them | pending v1 adapter conformance | T-01 |

Risk: read-only local data adapter surface. File paths and dataset access still require path validation and access control; those are not trading side effects.

## 3. Claims register

| ID | Capability | Claim, paraphrased | Source URL | Source type | Date read | Applies only if |
|---|---|---|---|---|---|---|
| C-01 | candles / local-file / bar-open-time | CoreX's file adapter is intended to load historical market data from local files. Exact accepted formats, column mapping, timestamp parsing, timezone and volume semantics must be derived from adapter implementation and fixture tests. | CoreX source: packages/corex-market-data/src/providers/FileDataProvider.js | implementation source (not vendor documentation) | 2026-11-28 | Depends on the specific dataset schema and import configuration |
| C-02 | replay / replay / event-time | Timed replay is a proposed capability only; it is not confirmed by the current provider implementation evidence. | pending | none | 2026-11-28 | Do not declare until adapter implements and tests replay |

## 4. Observation log

No real file dataset has been captured in this record. Add redacted representative CSV/JSON fixtures only after verifying license/ownership and removing sensitive data. `test/fixtures/file/` contains no approved fixture payloads yet.

## 5. Gaps and contradictions

| ID | Description | Affects claim | Resolution path | Status |
|---|---|---|---|---|
| G-01 | Supported file formats and required columns not yet tied to evidence fixture | C-01 | Inspect implementation, create fixtures for each supported format | open |
| G-02 | Timestamp timezone, ordering, duplicate handling and malformed-row behavior not observed | C-01 | Fixture-driven adapter tests | open |
| G-03 | Volume semantics depend on source dataset | C-01 | Preserve source metadata and avoid claiming standardized volume | open |
| G-04 | Timed replay capability not implemented/proven under v1 | C-02 | Implement replay only if required and test cancellation/order | open |
| G-05 | Dataset license/redistribution constraints vary by file owner | C-01 | Store dataset provenance and rights metadata | open |

## 6. Failure behavior

No failure behavior is promoted. Malformed CSV/JSON, missing columns, invalid timestamps, duplicate/out-of-order rows, empty files, cancellation and file access errors require fixture-backed tests.

## 7. Conformance tests

| ID | Test file | Fixture or live | Capability covered | Last pass |
|---|---|---|---|---|
| — | None | — | No v1 file-adapter conformance promotion | — |

## 8. Verdict

| Capability | Declared state | Highest supported state | Blocker |
|---|---|---|---|
| candles / local-file / bar-open-time | unknown | unknown | inspect adapter and add fixture-backed v1 tests |
| replay | unknown | unknown | implement and test before declaration |

Reviewer sign-off: pending
