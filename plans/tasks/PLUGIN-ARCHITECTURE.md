# Plugin Architecture Consolidation — Plugin Manager + Connection Manager lifecycle

**Status:** PARTIAL — durable user-owned installation and connection enforcement are implemented in source; migrations 042/043 and real PostgreSQL verification remain pending  
**Authority:** Owen approval 2026-12-13; `plans/ROADMAP.md` row SX-1; `plans/architecture/ACCOUNTING_ENGINE_ARCHITECTURE.md` (§2); `plans/decisions.md` (2026-08-23 Socket_X account model); `packages/corex-gateway/AGENTS.md`.  
**Sequence:** Independent of A5–A8 accounting chain; depends on corex-gateway foundations already shipped.  
**Branch / checkout:** `r2/runtime-correctness-and-security`. Preserve all pre-existing dirty/untracked work. No commit, push, build or migration application.

## 1. Problem

Plugin Manager and Connection Manager foundations exist in `packages/corex-gateway/` (PluginManager, ConnectionManager, socketx routes, capability discovery) but mutating plugin/connection/operation HTTP routes remain unmounted. Read-only discovery is mounted at `/api/integrations` and `/api/capabilities`. The plugin lifecycle (install, version, capabilities) and connection lifecycle (URLs, API keys, broker accounts, local bridge endpoints, health) need complete read/write API coverage.

## 2. Scope (this task)

Implement once, in `packages/corex-gateway/` and `engine/`:

- **Plugin Manager lifecycle** — plugin installation, versioning, capability discovery; read/write routes for plugin registration and configuration.
- **Connection Manager lifecycle** — connection instances, endpoints/URLs, credentials, account mappings, health checks; read/write routes.
- **Mounting** — mutating plugin/connection/operation routes mounted behind `authGuard` + rate limiter, alongside existing read-only discovery routes.
- **Identity separation** — plugin installation/version/capabilities belong to Plugin Manager; URLs, API keys, broker accounts, local bridge endpoints and connection health belong to Connection Manager.
- **Runtime pinning** — runtime pins an account + connection + plugin/settings version (per `packages/corex-gateway/AGENTS.md`).
- **No competing implementation** — plugin and connection lifecycle logic lives only in corex-gateway; no duplicate managers in engine/ or elsewhere.
- **Tests** — plugin CRUD, connection CRUD, health checks, route mounting, auth/rate-limit enforcement.

## 3. Non-goals (explicit)

- No Socket_X execution authority changes (Socket_X task owns that).
- No accounting changes (A-series owns that).
- No real broker credentials or LIVE enablement.
- No frontend changes.
- No production build, no database migration application, no runtime restart.

## 4. Required invariants

- Plugin Manager owns installation/version/capabilities; Connection Manager owns URLs/credentials/accounts/health.
- Runtime pins account + connection + plugin/settings version.
- No plugin writes ledger rows directly (accounting is the sole financial authority).
- All routes behind `authGuard` + user rate limiter.

## 5. Acceptance

- New route files under `packages/corex-gateway/src/http/` for plugin and connection lifecycle.
- Routes mounted in `engine/server.js` alongside existing discovery routes.
- Tests covering CRUD, auth, rate limiting, health checks.
- All existing gateway tests continue to pass.
- Node `--check` passes on all new/modified files.
- Task record updated with evidence.

## 6. Files (tentative)

- `packages/corex-gateway/src/http/pluginRoutes.js` (new or extend)
- `packages/corex-gateway/src/http/connectionRoutes.js` (new or extend)
- `packages/corex-gateway/src/http/operationRoutes.js` (new or extend)
- `engine/server.js` (mount new routes)
- `packages/corex-gateway/test/pluginLifecycle.test.js` (new)
- `packages/corex-gateway/test/connectionLifecycle.test.js` (new)

## 7. Implementation evidence

- `/api/plugins`, `/api/connections`, and `/api/operations` are mounted behind `authGuard` and `userLimiter` in `engine/server.js`.
- Connection routes use `TradingAccountRepository` and authenticated `req.user.sub` ownership checks. Missing/foreign account access follows the account-not-found contract.
- `/api/operations/:messageId` is the mounted operation status route.
- Plugin lifecycle, connection lifecycle, operation lifecycle, and server route mounting use focused Jest coverage.

### Verification (2026-12-13)

- Operation lifecycle: 1 suite, 4 tests passed.
- Combined plugin/connection/server route verification: 3 suites, 28 tests passed.
- `node --check` passed for `engine/server.js`, `engine/routes/settingsController.js`, the plugin/connection/operation route files, and the focused lifecycle test files.
- No commit, push, migration application, build, or runtime restart was performed.
- No Accounting A5 repository work was performed.

### Remaining human verification

- Full PostgreSQL durability is blocked by missing `COREX_JOB_TEST_DATABASE_URL`.
- Real PAPER broker verification and broker conformance remain blocked by missing real broker credentials.
- LIVE verification remains denied.
- Arbitrary uploaded JavaScript plugin execution remains out of scope pending sandbox/security approval.

## 8. Current-checkout re-audit correction — 2026-12-19

- `PluginManager` still stores `_plugins` in a process-local `Map`. The server creates one shared `integrationPluginManager`, so installation state is global to the process rather than owned by the authenticated user.
- `POST /api/plugins` calls `pluginManager.install(pluginId)` without a user-owned installation record. Restarting the engine loses installation state.
- Account-scoped `POST /api/accounts/:accountId/connections` validates that the connector schema is registered, but does not verify that this user has a durable installation of the connector. The generic `/api/connections` path also uses an in-memory `ConnectionManager` cache for updates.
- Therefore the current route and unit-test completion does **not** satisfy the architecture invariant that plugin installations belong to users and account connections derive from those installations. This task remains PARTIAL.
- **SUPERSEDED BY SECTION 9:** the durable repository, user-scoped lifecycle routes, account ownership checks and runtime installation enforcement have since been implemented in source. Migrations remain unapplied, and PostgreSQL-backed acceptance is still pending.

## 9. Durable installation and connection enforcement — source implementation — 2026-12-19

- Added `user_plugin_installations` through additive migration `042_user_plugin_installations.sql`, keyed by `(user_id, plugin_id)`, with version, installed/uninstalled state and timestamps. Migration 042 also backfills existing account-owned connectors as `plugin_version='legacy'`, `status='installed'`, preserving existing configured connections after cutover. Migration is written but not applied.
- Added `PluginInstallationRepository` for user-scoped list/read/install/uninstall and account-owner resolution. The process-wide `PluginManager` is now a provider catalogue only; it no longer stores installation state in a global Map.
- `/api/plugins`, `/api/integrations` and `/api/capabilities` now derive installation status from the authenticated user's persisted records. Execution connectors are included from trusted execution manifests when an account connector schema exists; the internal PAPER adapter is not exposed as an external plugin.
- Both `/api/connections` and `/api/accounts/:accountId/connections` require the owning user's installation before creating a connector. `ConnectionRuntimeResolver` also verifies that the account owner still has the connector installed before resolving a runtime connection.
- Uninstall is rejected with HTTP 409 when the user's connector is pinned by a non-terminal data runtime. Execution connector pinning remains incomplete: migration 036 and `RuntimeDesiredStateRepository` persist only data connection ID/version/mode; there are no execution pin columns. `ConnectionRuntimeResolver` already supports `purpose: 'execution'`, but `RuntimeLifecycle` does not call it for the broker path; it only copies an optional execution ID/version into `brokerConfig`. `RuntimeBrokerFactory` still hardcodes PAPER to `CoreXPaperDriver` and LIVE to `MetaApiDriver`; `MetaApiDriver` loads only `MetaApiConnector`, and `MetaApiConnector` is an explicitly unavailable placeholder. `trading_accounts.broker_binding` remains the legacy `{adapter, credentialRef}` shape. Keep LIVE disabled; plugin catalogue/install state does not establish runtime execution connector support or safe ownership.
- Generic connection-manager recovery now reloads durable connection rows. Configuration updates write a new immutable `connection_settings_versions` revision while preserving encrypted credentials. Enable/disable state is persisted by `ConnectionsService`; additive migration `043_connection_disabled_status.sql` extends the status constraint and is written but not applied. Health remains a transient diagnostic observation.
- **FOCUSED VERIFICATION:** gateway 5 suites / 41 tests PASS; corex-accounts 1 suite / 15 tests PASS; engine resolver/settings/server integration 3 suites / 47 tests PASS. Combined: 9 suites / 103 tests PASS. `node --check engine/server.js` PASS.
- **STATIC MIGRATION VERIFICATION:** `engine/test/pluginInstallationMigration.test.js` — 1 suite / 2 tests PASS, covering migration 042's legacy account-connector backfill and migration 043's disabled status constraint. This is source-level SQL inspection only; it does not prove PostgreSQL execution.
- **MIGRATION RUNNER BLOCKER:** `db/migrate.js` wraps each SQL file in `withTransaction`, but migrations 042/043 contain their own `BEGIN/COMMIT`; PostgreSQL inner commits end the runner transaction before the migration ledger insert. The runner also currently includes manual `029_verify.sql` as a migration. Correct and test migration discovery/transaction ownership before applying 042/043.
- **ACCEPTANCE STILL PENDING:** after the migration runner is corrected, apply migrations 042 and 043 only to an authorized disposable PostgreSQL test database; verify user isolation, installation persistence across engine restart, active-runtime uninstall rejection, disabled connection recovery, and encrypted settings revision history against PostgreSQL. No migration or DB write was performed in this implementation pass.
- **SAFETY:** all pre-existing dirty and untracked work preserved. No migration application, normal DB write, runtime restart, build, commit or push.
