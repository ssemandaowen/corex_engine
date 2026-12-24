# BT-0R — Backtest evidence review and baseline reconciliation

**Status:** BLOCKED — one-pass review completed with evidence blockers  
**Owner:** ChatGPT (review, approval and merge delegated by Owen on 2026-12-24)  
**Baseline:** `main` at `c053a8f2f795ba9539863ccc3467bb222d52b947`  
**Report:** `plans/Audit/BT-0R-backtest-evidence-review.md`

## Objective

Reconcile the BT-0a ownership map, BT-0b failed-job triage and BT-0c deterministic golden-run evidence. Classify findings against the code and freeze the backtest baseline before package implementation.

## Scope

- Review the existing BT-0a and BT-0b evidence artifacts; do not repeat those audits.
- Review BT-0c's merged code, golden output and hosted test evidence.
- Compare current profit-factor calculations and record the canonical semantic contract.
- Record unavailable evidence and blockers without inventing results.

## Non-goals and guardrails

- Documentation and evidence reconciliation only.
- No code changes, test changes, golden-output changes, migrations or database writes.
- BT-0b uses the real CoreX database and SELECT-only queries. A backup must be created and verified with `pg_restore --list` before any query.
- Never change or delete existing database rows. Never drop or truncate.
- Do not change profit-factor implementation in BT-0R.
- Do not repeat an audit whose original evidence is merely missing; recover the original artifact.

## Acceptance criteria

- [x] BT-0c merge and test evidence confirmed.
- [x] Profit-factor contract recorded: gross profit / gross loss; no losses or no trades = null; losses with no profit = 0; JSON finite numbers or null only.
- [x] Current code mismatch documented without fixing it.
- [x] Missing BT-0a/BT-0b evidence identified.
- [x] Backup attempted before database triage; failure and no-query outcome recorded.
- [ ] BT-0a original report recovered and reconciled.
- [ ] BT-0b original report recovered; real CoreX database backup verified; SELECT-only taxonomy completed.
- [ ] BT-0R closeout accepted.

## Verification

- BT-0c dedicated GitHub Actions: 1 suite / 1 test passed.
- BT-0c full repository Jest: 72 suites / 796 tests passed.
- BT-0R itself made documentation-only changes; no test command was required or run.
- `pg_dump` failed because configured PostgreSQL at `localhost:5432` refused the connection. A zero-byte file remains from the failed dump; `pg_restore --list` failed with `input file is too short (read 0, expected 5)`. No valid backup exists and no DB query was run.

## Handoff

Exact next action: recover the two original BT-0a/BT-0b reports and restore the real CoreX PostgreSQL service. Back up and verify the database before running the original read-only BT-0b triage. Do not rerun BT-0a or BT-0b audits. Keep BT-1 blocked until BT-0R is complete.
