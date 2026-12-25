# PAPER-01 implementation and verification evidence — 2026-12-25

## Status

Backend PAPER-01 scope implemented and verified in the isolated worktree. No LIVE execution enabled. The authoritative Google AI Studio frontend was not edited; its schema/API handoff is separate.

- Branch: `paper01/leveraged-accounting-20261224`
- Base: `6c41cca2066af668ca5a7f52ebc797c761cec16a` (main after PR #94)
- Worktree: `C:\Users\SBUM\Desktop\corex-paper01-20261224`
- Planning PR: #92 (merged)
- Implementation PR: pending

## Implementation summary

### Accounting authority

- Added `packages/corex-accounting` as the authoritative accounting domain package with exact-decimal settlement, cash movements, lot-aware positions, realized/unrealized P&L, margin, snapshots, and PostgreSQL persistence.
- `CoreXPaperDriver` no longer owns a competing local cash/position ledger. It delegates margin checks and fill posting to the accounting adapter.
- Cash movement idempotency reuses the original journal event timestamp; a repeated idempotency key with a changed payload is rejected as `ACCOUNTING_EXECUTION_EVENT_CONFLICT`.
- Durable accounting inbox processing has bounded attempts, dead-letter handling and controlled replay. The server starts/stops the in-process poller; Graphile Worker was not adopted.

### Runtime and recovery

- PAPER start requires funded accounting capital plus an account-owned data connection ID and positive immutable settings version; there is no provider fallback. Mark-to-market equity is not used as a substitute for funded balance.
- Recovery preserves the runtime's pinned initial allocation rather than recalculating it from a later balance. The account's pinned `maxDrawdownPct` is passed into the PAPER broker and blocks new entries at the threshold.
- Desired runtime state persists account ID, data connection ID and immutable data-settings version, optional execution connection ID/version, risk-settings snapshot and initial allocation.
- Runtime registry retains the pinned snapshots and per-runtime provider instance needed for persistence, tick routing and cleanup.
- Restore only starts ACTIVE rows with required account/data-settings/risk-snapshot/initial-allocation pins; if an optional execution connection is present, its settings version must also be pinned. Legacy incomplete PAPER rows are skipped; rows for deleted strategies are reconciled as STOPPED. Restore logs carry runtime, owner, account, mode, outcome and reason metadata.
- If desired-state persistence fails after boot, the just-started runtime is terminated and the start fails rather than leaving an untracked runtime.

### Connector and diagnostics

- Connector settings are DB-backed, versioned and immutable; credentials are encrypted and masked in public responses. Connection revocation takes an in-process connection claim before its transaction, locks the connection and persisted runtime rows, checks registered runtimes and boot reservations, audits stopped references, then marks the connection revoked. New in-process runtime reservations for that connection are fenced until revocation completes.
- Twelve Data is created as an isolated provider instance per runtime, with runtime-scoped source IDs so ticks cannot cross account/runtime boundaries.
- Retired per-user WebSocket/REST flags removed by migration 034 were not reintroduced; transport policy remains market-data-service owned.
- Runtime inventory is tenant-scoped for ordinary users and cross-tenant only for admins.
- WebSocket diagnostics include monotonic sequence, timestamps, close/drop reasons and last disconnect state.
- LIVE remains disabled; no MetaApi order execution or real-money order was enabled.

### Financial settings API

- Account balance/equity/margin responses come from Accounting, not legacy `pgStore` cash fields.
- If no accounting snapshot exists, the API returns null financial values rather than a synthetic default balance.
- PATCH rejects attempts to set `balance`, `cash`, `initialCash`, `initialCapital`, `equity` or margin fields.
- Backend schema/validation contracts are ready for the Google AI Studio frontend handoff. The frontend itself was not modified.
- The legacy `/history` ROI baseline still uses `pgStore.initialCash`/`cash` or a 10,000 fallback; it does not affect account funding or execution, but may misstate report ROI. It is recorded for a separate account-scoped reporting follow-up in `plans/KNOWN_ISSUES.md` §14.

## Migration and database safety

- Latest pre-migration backup: `C:\Users\SBUM\Desktop\corex-db-backups\2026-12-25\corex_engine-pre-PAPER01-046-resume-20261225.dump`
- `pg_dump -Fc`: exit 0.
- `pg_restore --list`: exit 0; 1,865,703 bytes.
- Source migrations 032–044 are present in this branch. SHA-256 comparison confirmed migrations 032–043 match the original dirty checkout byte-for-byte; migration 044 was preserved from the implementation worktree. Migration 042 and the transitional `user_plugin_installations` table are unchanged. Duplicate migration 045 was not retained; no 045 file exists. Migration 046 adds runtime connection pins.
- Migration 046 was applied transactionally after the verified backup. The general migration runner now strips file-level `BEGIN`/`COMMIT` wrappers so each migration remains inside the runner-owned transaction.
- The broad `db:migrate` legacy import/admin-seed path was not run.
- Integration writes used only test user `paper01_it_user_20261224` and account `cx_pap_paper01_it_20261224`. The account was archived and the user deactivated. Immutable journal history was retained; no existing user/account/trading rows were changed or deleted.

### Real database observations

- Post-restart read initially reported valuation `FRESH` with positive balance/equity, nonzero used margin and positive available margin.
- After the configured valuation-age threshold elapsed, the later read correctly reported `STALE` and null usable equity/margin while retaining the open EURUSD position and its lot/entry history.
- Deposit and withdrawal cash movements remained present after restart.
- Tenant-isolation read returned `true`.
- Replaying an idempotency key with a different payload returned `ACCOUNTING_EXECUTION_EVENT_CONFLICT`; no duplicate journal event was posted.
- The task-created test account remains archived and its test user inactive.

## Verification

- Focused suite before final release pass: 42 suites / 537 tests passed.
- Focused package/runtime suite: 42 suites / 537 tests passed.
- Account/connector extraction and financial-settings targeted suite: 6 suites / 35 tests passed.
- Focused pinned-runtime/restore/controller suite after final pin checks: 7 suites / 83 tests passed.
- Final full Jest suite in the isolated worktree: 102 suites / 1,090 tests passed with `test/multipart-upload-fix.test.js` excluded. The unfiltered run executed 103 suites / 1,091 tests; its only failure was that unrelated test's attempt to resolve Vite, which is not installed in the worktree dependency tree.
- Final targeted connection-revocation/reservation suites: 2 suites / 16 tests passed after the in-process deletion fence and STOPPING-runtime guard were added.
- `node --check` passed for `RuntimeLifecycle.js`, `RuntimeRegistry.js` and `connectorSettingsService.js`; `git diff --check` passed. Jest uses `--forceExit` because of the existing open-handle issue in `plans/KNOWN_ISSUES.md` §12.
- Jest is run with `--forceExit` because the repository has the known open-handle issue documented in `plans/KNOWN_ISSUES.md` §12. This is a process-exit mitigation, not a teardown fix.