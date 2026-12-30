# Accounts workspace closeout

**Date:** 2026-11-26
**Status:** Account identity and provider-connection management implemented; ledger-backed Funds & Risk UI now consumes the account snapshot route, while browser visual acceptance, disposable-DB provider/runtime binding and real provider verification remain open.

## Implemented in this pass

- ChatGPT-style top-left sidebar collapse control beside the unboxed CoreX logo; collapsed logo reopens the sidebar.
- Full-width Accounts workspace sections: Overview, Accounts, Data & Connectors, Funds & Risk.
- Account create/list/select/default/archive flows, including archive guard when a non-terminal runtime references the account.
- Archived account history with owner-checked Restore action. Restore uses a transaction, per-user/type advisory lock, active account limit enforcement, and default promotion only if no active default exists.
- Account-scoped provider connection create/edit/revoke with encrypted secrets and versioned non-secret config persisted in PostgreSQL.
- Provider catalogue discovered from ProviderManifest plus server connection schemas. Current declarations: Twelve Data, Yahoo, File, PAPER execution and MetaApi execution.
- Frontend normalizes recognized legacy axis labels into canonical data/execution values. Unknown labels remain validation failures.
- Revoked connection history is included in account connection reads; revoked credentials are not silently reactivated.
- Provider numeric form fields preserve empty input instead of coercing it to zero.

## Verified

- `front_end_next` TypeScript check passes.
- `front_end_next` tests: 17/17 pass.
- Focused backend tests: 4 suites / 34 tests pass (`TradingAccountRepository`, `settingsController`, `connectorSettingsService`, `corex-accounts/connections`).
- `node --check` passes for changed account route and repository files.
- Vite transforms for AccountsPage and its contracts return HTTP 200 on port 5174.

## Not yet end-to-end complete

1. **Provider/runtime binding:** runtime launch currently receives accountId but not explicit data/execution connection IDs or settings versions. `ConnectionRuntimeResolver` has no runtime/job consumers, and the process-wide market-data provider path remains. A correct implementation requires per-runtime provider instances and source-aware market-event routing; do not pass account credentials into the existing global singleton.
2. **Provider verification:** a saved connection is labelled CONFIGURED, not CONNECTED. There is no provider-specific test/health action yet. Do not claim network connectivity from a successful database save.
3. **Funds & Risk:** no journal tables or `packages/corex-accounting` package exist. Follow `plans/tasks/ACCOUNTING-A0-DISCOVERY.md` and the approved accounting architecture. Do not add direct balance writes, fake equity or user-global initial cash as account funds.
4. **Live process:** the API at port 3000 is authenticated (unauthenticated catalogue probe returns 401). Source changes for restore and include-revoked connection reads require a deliberate engine restart before those backend routes are live. The engine process was not restarted in this pass.
5. **Visual acceptance:** no authenticated browser screenshot was available; Vite transform and automated checks are not a substitute for a visual browser review.

## Update — 2026-11-26 (follow-up implementation)

- Replaced strict connector-axis parsing with canonical normalization for common data/execution aliases and a safe `other` category for unfamiliar provider axes. A malformed/unfamiliar category no longer invalidates the entire catalogue response. Connection records use the same normalization.
- Removed the visible horizontal scrollbar from the Accounts primary tab strip while preserving horizontal touch/trackpad scrolling on narrow viewports. The previous bar was caused by `overflow-x: auto` combined with `scrollbar-width: thin`, not by the account data layout.
- Added a backend connector-schema registration API to `corex-accounts`: `registerConnectorSchema`, `getConnectorSchema`, and `listConnectorSchemas`. The authenticated catalogue is now generated from the registry rather than filtered against a second hardcoded ProviderManifest list. Provider packages can contribute additional schema definitions during engine startup; invalid axes/fields and duplicate registrations are rejected. Multiple same-provider connection rows remain supported.
- Added SweetAlert-style confirmation dialog treatment for account archive and connector revoke. Errors from archive/restore/revoke now surface in a shared dismissible action-error panel. Archive remains the safe user-facing lifecycle action; permanent deletion is intentionally not exposed because account references are retained by trading history and runtimes.
- Verification after this update: frontend TypeScript check PASS; frontend tests **17/17 PASS**; `corex-accounts` package tests **8/8 PASS**; `settingsController.test.js` **12/12 PASS**; `TradingAccountRepository.test.js` **5/5 PASS**; connector service and shim syntax checks PASS.
- **Not yet closed:** the engine process has not been restarted, so backend registry changes are source-level until restart. Provider-to-runtime connection pinning and per-runtime provider instance isolation remain open. Funds & Risk remains unimplemented beyond the truthful ledger boundary: the approved architecture requires A1 domain decisions and the `corex-accounting` package before any financial values or funding/risk write controls can be exposed. No migration or account/credential mutation was performed.

## Update — 2026-12-14

- Added `accountsApi.accounting(accountId)` for `GET /api/accounts/:accountId/accounting`.
- Added typed Zod validation for the journal-derived account snapshot, positions and exact-decimal string fields.
- Replaced the Funds & Risk placeholder with server snapshot loading, unavailable, equity/margin/position and valuation-status UI.
- Frontend typecheck: PASS.
- Frontend tests: 56/56 PASS.
- High-memory Vite build with 4096 MB heap: PASS; 3209 modules transformed and dist/ produced in 10m33s. Chunk-size warnings remain for Monaco and main bundles.
- No browser screenshot or authenticated interaction was produced. Ports 3000, 5173 and 5174 were offline, and no runtime restart was performed.

## Safety

No migrations, DB writes, account mutations, provider credential writes, destructive Git operations, commits or branch switches were performed.