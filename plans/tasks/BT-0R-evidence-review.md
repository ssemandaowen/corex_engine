# BT-0R — Backtest evidence review and baseline reconciliation

- **Status:** DONE — one-pass reconstruction and reconciliation complete
- **Owner:** ChatGPT (review, approval and merge delegated by Owen on 2026-12-24)
- **Baseline:** `main` at `d796c191961dd7771ddbec0c50820df499799ba4`
- **Report:** `plans/Audit/BT-0R-backtest-evidence-review.md`
- **Reconstructed evidence:** `plans/Audit/BT-0a-reconstructed-2026-12-24.md`; `plans/Audit/BT-0b-reconstructed-2026-12-24.md`

## Objective

Reconcile the BT-0a ownership map, BT-0b failed-job triage and BT-0c deterministic golden-run evidence. Classify findings against the code and freeze the backtest baseline before package implementation.

## Scope

- Recover the original BT-0a/BT-0b evidence once across all repository surfaces. If missing, reconstruct each once from current code/real DB under owner authorization and label as reconstructed.
- Review BT-0c's merged code, golden output and hosted test evidence.
- Compare current profit-factor calculations and record the canonical semantic contract.
- Record that original artifacts were unavailable and link the single authorized reconstructed reports without presenting them as recovered originals.

## Non-goals and guardrails

- Documentation and evidence reconciliation only.
- No code changes, test changes, golden-output changes, migrations or database writes.
- BT-0b uses the real CoreX database and SELECT-only queries. A backup must be created and verified with `pg_restore --list` before any query.
- Never change or delete existing database rows. Never drop or truncate.
- Do not change profit-factor implementation in BT-0R.
- Do not repeat the search or rebuild these reports again unless later source changes invalidate a specific finding.

## Acceptance criteria

- [x] BT-0c merge and test evidence confirmed.
- [x] Profit-factor contract recorded: gross profit / gross loss; no losses or no trades = null; losses with no profit = 0; JSON finite numbers or null only.
- [x] Current code mismatch documented without fixing it.
- [x] Original BT-0a/BT-0b reports searched once across branches, worktrees, stashes and untracked files; not recovered.
- [x] BT-0a reconstructed once from current main: 39 findings reconciled, routes/ownership/analytics mapped.
- [x] Real CoreX database custom-format backup created and verified before any SQL query.
- [x] BT-0b reconstructed once using SELECT-only triage; current taxonomy and zero-stuck-job result recorded.
- [x] BT-0R closeout accepted under delegated authority.

## Verification

- BT-0c dedicated GitHub Actions: 1 suite / 1 test passed.
- BT-0c full repository Jest: 72 suites / 796 tests passed.
- BT-0R itself made documentation-only changes; no test command was required or run.
- Real database identity: `corex_engine`, PostgreSQL 18.1, `::1:5432`, user `postgres`.
- Backup: `C:\\Users\\SBUM\\Desktop\\corex-db-backups\\2026-12-24\\corex_engine-pre-PAPER01-20261224.dump`; 1,850,024 bytes; `pg_dump -Fc` exit 0; `pg_restore --list` exit 0.
- SELECT-only snapshot: 170 jobs — 76 succeeded, 93 failed, 1 cancelled; 25 normalized error groups; no queued/running/stuck jobs under the configured 15-minute stale threshold.
- BT-0b report contains the executed SELECT statements and exact group counts. No database rows were modified.

## Handoff

BT-0R is complete. BT-1 is unblocked and is the next backtest workstream after the earlier roadmap PAPER-01 item. No further BT-0a/BT-0b reconstruction is authorized or needed.
