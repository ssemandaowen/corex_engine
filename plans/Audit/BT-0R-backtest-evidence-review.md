# BT-0R — Backtest evidence review and baseline reconciliation

**Date:** 2026-12-24  
- **Status:** DONE — one-pass reconstruction and reconciliation completed
- **Baseline:** `main` at `d796c191961dd7771ddbec0c50820df499799ba4` (current main after PR #93)
- **Authority:** Owen delegated review, approval and merge authority on 2026-12-24
- **Scope:** Documentation/evidence reconciliation only; no code, tests, golden output, migrations or DB rows changed
**Authority:** Owen delegated review, approval and merge authority to ChatGPT for staged roadmap work on 2026-12-24. Recorded in `plans/ROADMAP.md` in this PR.  
**Scope:** Documentation and evidence reconciliation only. No code, tests, golden output, database rows, migrations, or production settings changed.

## 1. Executive result

BT-0c is confirmed and merged. The original BT-0a/BT-0b reports were not recovered in the one authorized search across branches, worktrees, stashes and untracked files. Under Owen's explicit 2026-12-24 authorization, each was reconstructed exactly once from the current main code and real CoreX database, clearly labelled as reconstructed:

- `plans/Audit/BT-0a-reconstructed-2026-12-24.md` — 39 UP/JOB/SIM/REP findings reconciled against main at `d796c191961dd7771ddbec0c50820df499799ba4`, route inventory, ownership map and analytics duplication review.
- `plans/Audit/BT-0b-reconstructed-2026-12-24.md` — real database backup verified; SELECT-only job taxonomy completed. Current snapshot: 170 jobs (76 succeeded, 93 failed, 1 cancelled), zero queued/running/stuck jobs.

**BT-0R is DONE.** No production source, tests, golden output, migrations or database rows were changed. BT-1 is now unblocked by BT-0R and may start under delegated authority.

## 2. Evidence inventory and classification

| Lane | Classification | Evidence checked | Result |
|---|---|---|---|
| BT-0a — ownership map | RECONSTRUCTED / RECONCILED | `plans/Audit/BT-0a-reconstructed-2026-12-24.md`; current main source baseline `d796c191961dd7771ddbec0c50820df499799ba4`. | 39 findings classified; route and ownership maps completed; one backtest analytics owner recommended (`corex-backtest`), with `corex-portfolio` retaining portfolio analytics. No code/test changes. |
| BT-0b — failed-job triage | RECONSTRUCTED / COMPLETE | `plans/Audit/BT-0b-reconstructed-2026-12-24.md`; real `corex_engine` PostgreSQL 18.1 on `::1:5432`; backup verified before SELECTs. | 170 jobs: 76 succeeded, 93 failed, 1 cancelled; 25 normalized error groups; zero stuck active jobs; exact SELECT statements and progress-stage distribution recorded. No DB writes. |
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

## 4. Database backup and BT-0b SELECT-only triage

The real CoreX configuration was read from `Desktop/corex/.env` without printing credential values. Identity SELECT confirmed database `corex_engine`, server `::1:5432`, PostgreSQL `18.1`, DB user `postgres`.

Before any query, a custom-format backup was created at:

`C:\Users\SBUM\Desktop\corex-db-backups\2026-12-24\corex_engine-pre-PAPER01-20261224.dump`

- `pg_dump -Fc`: exit code 0.
- Backup size: 1,850,024 bytes.
- `pg_restore --list`: exit code 0; archive is readable.

Only SELECT statements were then executed. The exact SQL and outputs are recorded in `plans/Audit/BT-0b-reconstructed-2026-12-24.md`. No INSERT, UPDATE, DELETE, DDL, migration, truncate, drop, job retry or replay was run. Existing database rows were not changed.

## 5. Prior discovery document limitations

`plans/architecture/BACKTEST_PIPELINE_DISCOVERY_AND_HANDOFF.md` is a source-level discovery record dated 2026-11-20. It contains useful UP/JOB/SIM/REP leads, but explicitly labels some report/analytics work partial and the resource baseline not benchmarked. It predates the current main baseline and is not evidence that BT-0a's requested current-checkout re-verification or BT-0b's database taxonomy passed.

The original BT-0a and BT-0b artifacts remain unrecovered. The two newly reconstructed reports are the single authorized replacements and are labelled accordingly. The historical 79-failure count is retained only as historical context; the current database snapshot has 93 failed jobs.

## 6. Scope and safety checklist

- [x] Reviewed the merged BT-0c task/evidence and current profit-factor implementations.
- [x] Recorded the agreed profit-factor semantics for later implementation.
- [x] Searched once across repository/branches/worktrees/stashes/untracked files; original BT-0a/BT-0b reports not recovered.
- [x] Reconstructed BT-0a once from current main code; 39 findings reconciled and route/ownership/analytics maps completed.
- [x] Created and verified a readable custom-format backup of the real CoreX database before queries.
- [x] Reconstructed BT-0b once using SELECT-only SQL; taxonomy, attempt/date ranges, progress stages and stuck-job query recorded.
- [x] No code, test, golden-output, migration or DB row changes.
- [x] BT-0R acceptance criteria complete; mark DONE.

## 7. Closeout and next staged work

BT-0R is complete. The two reconstructed reports are the accepted evidence records for this baseline; do not repeat the search or rebuild them again unless later code changes invalidate a specific finding.

BT-1 is now unblocked. Its scope remains the package contracts and skeleton only: public API, injected ports, dependency direction and package-level tests. BT-2 remains dependent on BT-1. PAPER-01 is an independent earlier roadmap workstream and must use the verified real-database backup before any DB-backed tests; inspect each test's cleanup SQL before running it.
