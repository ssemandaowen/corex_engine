# BT-0R — Backtest evidence review and baseline reconciliation

**Date:** 2026-12-24  
**Status:** BLOCKED — one-pass review completed with evidence blockers  
**Baseline:** `main` at `c053a8f2f795ba9539863ccc3467bb222d52b947` (PR #85 merge)  
**Authority:** Owen delegated review, approval and merge authority to ChatGPT for staged roadmap work on 2026-12-24. Recorded in `plans/ROADMAP.md` in this PR.  
**Scope:** Documentation and evidence reconciliation only. No code, tests, golden output, database rows, migrations, or production settings changed.

## 1. Executive result

BT-0c is confirmed and merged. The BT-0a ownership-map report and BT-0b failed-job report could not be located in the repository or the user's Library. The older discovery document is explicitly partial and cannot substitute for those deliverables.

BT-0b also requires read-only triage against the real CoreX database, but the configured PostgreSQL endpoint at `localhost:5432` was unavailable. The required pre-query backup therefore could not be created or verified. No database query was run.

**BT-0R is therefore BLOCKED, not DONE.** BT-1 is blocked by BT-0R; BT-2 through BT-5 remain behind their existing dependencies. Do not repeat BT-0a/BT-0b audits: recover the original evidence files and restore access to the actual CoreX database first.

## 2. Evidence inventory and classification

| Lane | Classification | Evidence checked | Result |
|---|---|---|---|
| BT-0a — ownership map | UNKNOWN / NOT RECONCILED | The preserved `plans/tasks/BT-0.md` records the expected report path as `.corex-handoff/reports/BT-0a.md`. That report is absent from the working repository; Library search found the original lane prompt but not the report. | Cannot validate its finding-by-finding statuses, route inventory, callers, ownership comparison, analytics duplication review, or acceptance checklist. |
| BT-0b — failed-job triage | BLOCKED / UNKNOWN | The preserved BT-0 task records a historical snapshot of 128 jobs: 48 succeeded, 79 failed, 1 cancelled (2026-11-22), and expects `.corex-handoff/reports/BT-0b.md`. The report is absent from the repository and Library. | No current taxonomy, per-group timestamps, attempts, stuck-job IDs, or SELECT evidence is available. Historical counts are not asserted as current DB state. |
| BT-0c — deterministic golden run | CONFIRMED | Merged PR #85, task record, local and hosted output evidence, GitHub Actions. | Two deterministic runs match locally and on hosted Linux; the dedicated and full Jest workflows passed. |
| Profit-factor semantics | CONFIRMED mismatch | Current `utils/analytics.js` and `utils/metrics.js` on the reviewed main baseline, plus BT-0c output. | Two production calculations disagree with the required null/finite contract; no code change was made in BT-0R. |

### BT-0c verified evidence

- PR #85 was squash-merged on 2026-12-24 as `c053a8f2f795ba9539863ccc3467bb222d52b947`.
- Dedicated GitHub Actions run [50983763707](https://github.com/ssemandaowen/corex_engine/actions/runs/50983763707): **1 suite / 1 test passed**.
- Full repository Jest run [50983763721](https://github.com/ssemandaowen/corex_engine/actions/runs/50983763721): **72 suites / 796 tests passed**.
- Local Windows and hosted Ubuntu normalized-output SHA-256: `cdbecb45dd74a5b51d6790d297146aa82b344f0e731a48dd10765b915e4831f9`.
- The fixture was synthetic EURUSD 1m data (120 bars), with six closed long trades and net profit 3 on initial capital 10,000. DB persistence was stubbed; query calls were zero. This is a deterministic pipeline baseline, not real-market or financial-correctness proof.
- The golden result records `profitFactor: 0` for an all-winning sample. That is current behavior, not the accepted semantic contract.

## 3. Profit-factor contract and current mismatch

The contract is frozen for later implementation:

1. `profitFactor = grossProfit / grossLoss` when gross loss is positive.
2. No losses **or** no trades: `null`.
3. Losses with no profit: `0`.
4. JSON output contains finite numbers or `null` only; never `Infinity`, `NaN`, or numeric strings.

Code observations on the reviewed main baseline:

- `utils/analytics.js`, `trades.computeStats()`: computes `null` when `grossLoss === 0`, then coalesces that value to `0` in both `profitFactor` and `raw.profitFactor`. Consequently an all-winning sample and an empty trade list return zero instead of null. When losses exist and gross profit is zero, the ratio is correctly zero.
- `utils/metrics.js`, `MetricsAccumulator.getSnapshot()`: returns `Infinity` when gross profit is positive and gross loss is zero; returns zero for no trades and for losses with no profit. A direct snapshot therefore violates the finite-number-or-null contract. JSON stringification may turn non-finite numeric values into null, but serialization side effects are not an acceptable domain contract.
- `MetricsAccumulator` classifies break-even trades (`profit <= 0`) as losses for its `losingTrades` count, whereas analytics classifies only negative-profit trades as losses. This is a separate reporting inconsistency to retain for later review; it was not changed here.

No source, test, or golden output was changed. BT-0R records the semantic decision and mismatch only.

## 4. Database backup and BT-0b blocker

The real CoreX database configuration was read from the existing `Desktop/corex/.env` file without printing or exposing credential values. The configured host/port resolved to local PostgreSQL on `localhost:5432`.

Before any query, a custom-format backup was attempted to:

`C:\Users\SBUM\Desktop\corex-db-backups\2026-12-24\corex_engine-pre-BT0R-20261224.dump`

Actual `pg_dump` result:

```text
pg_dump: error: connection to server at "localhost" (::1), port 5432 failed: Connection refused (0x0000274D/10061)
    Is the server running on that host and accepting TCP/IP connections?
connection to server at "localhost" (127.0.0.1), port 5432 failed: Connection refused (0x0000274D/10061)
    Is the server running on that host and accepting TCP/IP connections?
```

The failed `pg_dump` left a zero-byte file. A subsequent `pg_restore --list` check failed with `input file is too short (read 0, expected 5)`, confirming that the file is not a readable backup. No `SELECT`, `INSERT`, `UPDATE`, `DELETE`, DDL, migration, or other database operation was run. No service or container was started because no verified PostgreSQL service/container or data directory was identified. The database blocker is therefore genuine and remains open.

## 5. Prior discovery document limitations

`plans/architecture/BACKTEST_PIPELINE_DISCOVERY_AND_HANDOFF.md` is a source-level discovery record dated 2026-11-20. It contains useful UP/JOB/SIM/REP leads, but explicitly labels some report/analytics work partial and the resource baseline not benchmarked. It predates the current main baseline and is not evidence that BT-0a's requested current-checkout re-verification or BT-0b's database taxonomy passed.

The original BT-0a and BT-0b report artifacts must be recovered from their original agent handoff location. Do not reconstruct their conclusions from the prompt or treat the historical 79-failure count as current.

## 6. Scope and safety checklist

- [x] Reviewed the merged BT-0c task/evidence and current profit-factor implementations.
- [x] Recorded the agreed profit-factor semantics for later implementation.
- [x] Checked for BT-0a/BT-0b report artifacts in the repository and Library; not found.
- [x] Attempted the required real-database backup before any BT-0b query.
- [x] Recorded the actual backup failure; no DB query or mutation occurred.
- [x] No code, test, golden-output, migration, or production changes.
- [ ] BT-0a ownership map can be reconciled — blocked by missing original report.
- [ ] BT-0b failure taxonomy can be verified — blocked by missing report and unavailable real database backup.
- [ ] BT-0R can be marked DONE — blocked until both evidence gaps are resolved.

## 7. Exact unblock conditions

1. Recover the original `.corex-handoff/reports/BT-0a.md` and `BT-0b.md` artifacts; do not repeat their audits.
2. Restore the actual CoreX PostgreSQL service at the configured endpoint. Confirm the target database identity from the CoreX configuration without exposing secrets.
3. Create a fresh custom-format backup and verify it with `pg_restore --list`. Only then run the original BT-0b read-only SELECT triage. Do not change or delete any existing rows.
4. Reconcile the recovered evidence once against the current code, close BT-0R, then unblock BT-1 under the recorded delegated authority.

Until then, BT-1 is BLOCKED and its dependants remain unstarted. Independent staged work such as PT-1 and PAPER-01 can proceed only when their own roadmap dependencies and the two-workstream limit permit.
