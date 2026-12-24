# BT-0b — Reconstructed failed-job triage (read-only)

- **Status:** RECONSTRUCTED ONCE — current real CoreX database snapshot
- **Date:** 2026-12-24
- **Database:** `corex_engine` on `::1:5432`, PostgreSQL 18.1, user `postgres`
- **Source baseline:** `main` at `d796c191961dd7771ddbec0c50820df499799ba4`
- **Worktree:** `corex-bt0r-reconstructed-20261224`
- **Method:** custom-format backup, verified restore listing, SELECT-only SQL
**Important:** This is a newly reconstructed report, not the original BT-0b report and not a claim that the original audit was recovered.

## 1. Backup — completed before any query

CoreX connection settings were loaded from the existing `Desktop/corex/.env` without printing credential values. The database identity query confirmed:

| Field | Value |
|---|---|
| Database | `corex_engine` |
| Server address | `::1` |
| Port | `5432` |
| PostgreSQL | `18.1` |
| DB user | `postgres` |

Backup file:

`C:\Users\SBUM\Desktop\corex-db-backups\2026-12-24\corex_engine-pre-PAPER01-20261224.dump`

- Format: PostgreSQL custom archive (`pg_dump -Fc`)
- Size: **1,850,024 bytes**
- `pg_dump`: exit code 0
- `pg_restore --list`: exit code 0
- File is non-empty and readable as a PostgreSQL archive.

The earlier zero-byte failed backup from the offline attempt is not used. No existing database row was changed, deleted or inserted.

## 2. Snapshot totals

The table inventory confirmed `public.corex_jobs` exists. The inspected columns include `id`, `type`, `status`, `user_id`, `payload`, `progress`, `result`, `error`, `attempts`, `max_attempts`, `run_at`, `locked_at`, `locked_by`, `created_at`, `updated_at`.

Actual query output:

| Type | Status | Count |
|---|---|---:|
| backtest.run | succeeded | 76 |
| backtest.run | failed | 93 |
| backtest.run | cancelled | 1 |
| **Total** | | **170** |

This is a current 2026-12-24 snapshot. It replaces the historical 2026-11-22 snapshot of 128 jobs / 79 failed; that older count must not be represented as current.

## 3. Failed-job taxonomy

All 93 failed jobs were grouped by normalized error text, with attempt range and creation-date range. The final progress stage was also grouped separately. The groups below sum to 93.

| Normalized error | Count | Attempts | Created range | Classification |
|---|---:|---:|---|---|
| `VALIDATION_FAILED: Offline mode requires a valid file path or uploadId.` | 21 | 2–2 | 2026-04-25 to 2026-05-14 | Input/dataset selection validation |
| `No bars in selected range.` | 13 | 2–2 | 2026-03-13 to 2026-07-12 | Dataset/range produced no usable bars |
| `WORKER_STALE` | 11 | 2–2 | 2026-03-13 to 2026-03-22 | Worker/lock recovery |
| `ENOENT ... data/uploads/by-symbol/BTC_USD/...csv` | 7 | 2–2 | 2026-03-14 to 2026-03-15 | Missing uploaded dataset file |
| No error text | 6 | 1–2 | 2026-03-22 to 2026-04-24 | Incomplete failure evidence; progress stage retained |
| `DATA_UNAVAILABLE: EURUSD ... HTTP 404` | 6 | 2–2 | 2026-07-14 to 2026-11-21 | Provider symbol/endpoint data unavailable |
| `Unable to read or decompress CSV data` | 6 | 1–1 | 2026-11-30 | Offline CSV/gzip input |
| `DATA_UNAVAILABLE: BTCUSD ... HTTP 404` | 2 | 2–2 | 2026-07-14 | Provider symbol/endpoint data unavailable |
| `dataForge.readFileSync(...).fromCSV is not a function` | 2 | 2–2 | 2026-04-24 | Historical implementation/API mismatch; current main uses `dataForge.fromCSV` |
| `Mark-to-market equity must be finite and non-negative` | 2 | 1–1 | 2026-11-30 | Financial/domain validation; no current producer found in the audited source tree |
| `No active data provider` | 2 | 2–2 | 2026-09-03 to 2026-11-11 | Provider configuration/availability |
| Strategy security scanner rejects `require("corex-strategy-engine")` | 2 | 2–2 | 2026-11-10 | Strategy sandbox/allow-list mismatch |
| `Cannot find module './src/legacy/twelvedata'` | 1 | 2–2 | 2026-11-29 | Historical market-data module path failure; current baseline has the legacy provider file |
| `Class extends value undefined is not a constructor or null` | 1 | 2–2 | 2026-11-10 | Strategy compilation/runtime |
| `Compile failed: symbols must be a non-empty array` | 1 | 2–2 | 2026-11-24 | Strategy configuration validation |
| `DATA_UNAVAILABLE: BUSDTC ... HTTP 404` | 1 | 2–2 | 2026-07-14 | Provider symbol/data unavailable |
| ENOENT opening report JSON `...::9e2f7230.json` | 1 | 1–1 | 2026-11-21 21:11 | Report artifact lookup/persistence |
| ENOENT opening report JSON `...::9ebc7421.json` | 1 | 1–1 | 2026-11-21 20:52 | Report artifact lookup/persistence |
| `getaddrinfo ENOTFOUND api.twelvedata.com` | 1 | 2–2 | 2026-07-14 | DNS/provider network |
| `Request failed with status code 404` | 1 | 1–1 | 2026-12-16 | Provider/API response; precise endpoint not recorded |
| `Stringify is not defined` | 1 | 2–2 | 2026-04-22 | Strategy source runtime error |
| `Symbol 'EUR/USD' is not supported ... declared BTC/USD` | 1 | 1–1 | 2026-11-23 | Strategy/instrument declaration mismatch |
| `Symbol 'JPY/USD' is not supported ... declared BTC/USD` | 1 | 1–1 | 2026-12-15 | Strategy/instrument declaration mismatch |
| `Symbol 'USD/JPY' is not supported ... declared BTC/USD` | 1 | 1–1 | 2026-12-15 | Strategy/instrument declaration mismatch |
| Rule chain ends with `.value is not a function` | 1 | 2–2 | 2026-04-22 | Strategy DSL/API misuse |

### Progress-stage cross-check

The final progress stage for the 93 failed rows was:

| Last stage | Count |
|---|---:|
| FAILED | 79 |
| SAVING_REPORT | 6 |
| SIMULATION_RUNNING | 3 |
| LOADING_DATA | 2 |
| ANALYSIS_COMPLETE | 1 |
| ANALYZING_RESULTS | 1 |
| STARTED | 1 |
| **Total** | **93** |

The 11 `WORKER_STALE` rows were distributed across SAVING_REPORT (6), SIMULATION_RUNNING (2), ANALYSIS_COMPLETE (1), ANALYZING_RESULTS (1), and STARTED (1). The six rows with empty `error` were distributed across FAILED (3), LOADING_DATA (2), and SIMULATION_RUNNING (1). Empty error fields are not silently reclassified as successful.

## 4. Stuck-job check

The current worker recovery defaults are a 15-minute stale lock threshold and a 30-second recovery interval. `.env` sets `COREX_JOB_STALE_REQUEUE_INTERVAL_MS=30000`; no override for `COREX_JOB_LOCK_STALE_MS` or `COREX_JOB_REQUEUE_STALE_ENABLED` was present, so the source default of 15 minutes applies.

The SELECT checked:
- running jobs with null `locked_at` or `locked_at` older than 15 minutes;
- queued jobs with `run_at` older than 15 minutes.

**Result: 0 rows.** There are no currently queued or running jobs at all in the status snapshot. The 11 `WORKER_STALE` records are already terminal failed jobs, not currently stuck jobs.

Six failed rows have no error text; their IDs and last progress state are:

| Job ID | Attempts | Last stage | Last progress message |
|---|---:|---|---|
| `90c45427-6c3d-436a-be42-0ee13fad2b7f` | 2/2 | FAILED | BACKTEST FAILED -> No bars in selected range. |
| `dd8d0d6f-cf28-4db8-a110-c7cf3b7f8ea7` | 2/2 | LOADING_DATA | Loading data (file:true symbol:true)... |
| `0519938b-0eb8-4660-857a-465da3f9e85a` | 2/2 | LOADING_DATA | Loading data (file:false symbol:true)... |
| `a32256c0-b7e2-45b6-8624-af67a472a6eb` | 2/2 | SIMULATION_RUNNING | Simulation in progress... |
| `026e08d7-9dcf-4e70-8f61-9ce3e52dacea` | 2/2 | FAILED | BACKTEST FAILED -> No bars in selected range. |
| `ed6d7d07-0f44-4d4a-ab0d-4d18f457f9df` | 1/1 | FAILED | BACKTEST FAILED -> dataForge.readFileSync(...).fromCSV is not a function |

These are failed rows with missing `error` column values, not stuck active jobs.

## 5. Code-path correlation and classification

- **Input/dataset validation:** `backtestManager.validateOptions` rejects offline mode without a file path (`engine/backtestManager.js:75-110)); controller resolves uploads and throws `UPLOAD_FILE_MISSING` if neither symbol nor dedup path exists (`engine/routes/backtestController.js:780-810)). The historical message mentions an `uploadId` fallback not present in the current manager signature.
- **No bars:** current manager throws `No bars in selected range.` after filtering/range selection (`engine/backtestManager.js:490-520`).
- **Stale worker:** queue recovery marks exhausted jobs `WORKER_STALE` (`engine/services/jobQueue.js:289-341`); worker calls recovery every 30 seconds (`engine/workers/jobWorker.js:25,331-342`).
- **Provider errors:** TwelveData legacy provider throws symbol-not-found errors on 404 (`packages/corex-market-data/src/legacy/twelvedata.js:277`); provider factory rejects when no provider is active (`packages/corex-market-data/src/DataProviderFactory.js:149`); guarded resolver wraps provider failures (`packages/corex-market-data/src/backtestDataResolver.js:50-143`).
- **Strategy compilation:** strategy compiler validates declared symbols (`engine/services/strategyCompiler.js:209`); security scanner enforces require allow-list (`utils/security.js:139`).
- **CSV parser history:** current manager uses `dataForge.fromCSV` (`engine/backtestManager.js:398-400`); the old `dataForge.readFileSync(...).fromCSV` method chain is absent from current source. The November 30 decompression message also has no exact current producer in the audited tree; treat it as historical/unmapped until a new reproduction.
- **Report artifact:** report JSON is saved to the manager's configured storage path; DB save failures are logged and suppressed, while file save failures propagate (`engine/backtestManager.js:821-889`). The two historical ENOENT rows reference report files that are no longer present; the DB rows do not establish current filesystem existence.

## 6. Exact SELECT statements executed

The following SQL statements were executed with `psql -X -v ON_ERROR_STOP=1`. All were read-only SELECTs. No UPDATE, INSERT, DELETE, DDL, migration, truncate, drop, or job replay was executed.

```sql
SELECT current_database() AS database,
       current_user AS db_user,
       inet_server_addr() AS server_addr,
       inet_server_port() AS server_port,
       current_setting('server_version') AS server_version;

SELECT table_name
FROM information_schema.tables
WHERE table_schema='public'
  AND table_name IN (
    'corex_jobs','corex_users','trading_accounts','corex_accounts',
    'accounting_journals','accounting_inbox'
  )
ORDER BY table_name;

SELECT column_name, data_type
FROM information_schema.columns
WHERE table_schema='public' AND table_name='corex_jobs'
ORDER BY ordinal_position;

SELECT status, count(*)
FROM corex_jobs
GROUP BY status
ORDER BY status;

SELECT COALESCE(
         NULLIF(regexp_replace(btrim(error), E'\\s+', ' ', 'g'), ''),
         '(no error text)'
       ) AS normalized_error,
       count(*) AS jobs,
       min(attempts) AS min_attempts,
       max(attempts) AS max_attempts,
       min(created_at) AS oldest_created,
       max(created_at) AS newest_created,
       min(updated_at) AS oldest_updated,
       max(updated_at) AS newest_updated
FROM corex_jobs
WHERE status='failed'
GROUP BY 1
ORDER BY jobs DESC, normalized_error;

SELECT COALESCE(progress->>'stage','(no stage)') AS stage, count(*)
FROM corex_jobs
WHERE status='failed'
GROUP BY 1
ORDER BY 2 DESC,1;

SELECT COALESCE(
         NULLIF(regexp_replace(btrim(error), E'\\s+', ' ', 'g'), ''),
         '(no error text)'
       ) AS normalized_error,
       COALESCE(progress->>'stage','(no stage)') AS last_stage,
       count(*) AS jobs,
       min(attempts) AS min_attempts,
       max(attempts) AS max_attempts,
       min(created_at) AS oldest_created,
       max(created_at) AS newest_created
FROM corex_jobs
WHERE status='failed'
GROUP BY 1,2
ORDER BY jobs DESC, normalized_error, last_stage;

SELECT type, status, count(*)
FROM corex_jobs
GROUP BY type, status
ORDER BY type, status;

SELECT id, type, attempts, max_attempts, created_at, updated_at, progress, error
FROM corex_jobs
WHERE status='failed'
  AND (error IS NULL OR btrim(error)='')
ORDER BY created_at;

SELECT id, type, status, attempts, max_attempts, created_at, updated_at,
       locked_at, locked_by, left(COALESCE(error,''),240) AS error
FROM corex_jobs
WHERE status IN ('running','queued')
  AND (
    (status='running' AND (locked_at IS NULL OR locked_at < NOW()-INTERVAL '15 minutes'))
    OR
    (status='queued' AND run_at < NOW()-INTERVAL '15 minutes')
  )
ORDER BY created_at;
```

## 7. Verification limitations

- Database snapshot is real CoreX PostgreSQL, not a demo or separate test database.
- This is historical-job triage. No current active job was found, and no jobs were retried or changed.
- Error taxonomy is based on persisted error/progress fields. It does not prove that every historical error still reproduces on current code.
- The database contains old jobs spanning March–December 2026; code paths have changed over that period. Messages explicitly marked historical/unmapped must not be treated as current defects without reproduction.
- No test suite was run during BT-0b. Candidate DB tests must still be inspected for destructive setup/teardown before execution.
- No existing row was changed or deleted.

## 8. Search result for original evidence

The authorized one-pass search across the repository, all reachable branches, registered worktrees, stashes and untracked files found no original BT-0b report. This file is the one authorized reconstruction from the current database snapshot.