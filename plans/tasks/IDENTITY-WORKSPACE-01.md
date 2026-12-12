# IDENTITY-WORKSPACE-01 — User isolation, workspace persistence and Strategies UX

> Status: IN_PROGRESS
> Owner: ChatGPT (implementation) with Owen as product owner
> Started: 2026-11-27
> Authority: Owen explicitly authorized this task in chat on 2026-11-27.
> Primary implementation target: `front_end_next/` only. Legacy `front_end/` is read-only.

## Outcome

Ensure a sign-in/account context transition cannot expose another user's forms, cached data, runtime controls or realtime events; preserve each user's Strategies editor workspace; and complete the requested Strategies authoring/runtime UX improvements without changing trading semantics.

This task covers **both** switching trading accounts within one authenticated user and signing out/in as a different user. These are separate identity scopes and must not be conflated.

## Locked product and safety decisions

1. Authenticated `userId` is the security/ownership boundary. Selected `accountId` is a subordinate trading context. A selected account change is not a user identity change.
2. Signing out, switching accounts, closing a tab or changing users must **not** implicitly stop a running strategy/runtime. A runtime remains owned by the original authenticated user and its assigned account until an explicit authorized stop or its own lifecycle policy terminates it.
3. A newly authenticated user may only list, inspect, subscribe to and control their own resources. Backend authorization is authoritative; hiding UI is not security.
4. On sign-out/user change, stale forms, queries, in-flight responses and realtime subscriptions from the previous identity must not render in the new identity context.
5. Account changes reset account-scoped selection/forms/subscriptions and account-scoped cache only; user-owned strategies and user-wide editor workspace remain available.
6. Strategy source and saved parameter defaults remain separate from per-runtime overrides. Runtime overrides never mutate saved strategy defaults.
7. Workspace UI state is per authenticated user and workspace/project scope, versioned and validated. It contains editor/panel state only, never credentials, tokens or secret provider settings.
8. The Strategies editor in `front_end_next` migrates from CodeMirror to Monaco, loaded lazily with correct Vite worker setup.
9. Validation/compiler/save feedback uses transient toast notifications. The notification bell is reserved for significant operational events (runtime lifecycle, order fill/reject, broker disconnect, runtime failure and risk events), not routine editor changes.
10. Reduce Strategies page chrome and reclaim editor space. Keep the workspace compact; remove redundant headings/count labels and inline success/status cards.
11. Runtime health and WebSocket transport are distinct signals. The primary server/server-off indicator must represent authoritative engine health, not merely an open socket.
12. Runtime start is initiated through a focused modal/ticket with account, strategy, supported mode, symbol, timeframe, editable schema parameters and applicable risk settings. The server revalidates ownership, mode capability and parameter schema.

## Scope and work packages

### A. Identity transition and cache isolation
- Trace auth session, account selection, TanStack Query keys/cache, form state and realtime client lifecycle.
- Key all user-owned queries by authenticated user identity; account-scoped resources additionally include account identity.
- On sign-out or authenticated user change: cancel in-flight work, clear previous-user query/cache state, reset transient form state, close old realtime transport/subscriptions, and establish a fresh authenticated connection only after the new session is ready.
- Guard against late responses from an old identity writing into the new identity's UI/cache.
- On account switch within one user: reset only account-scoped forms/resources/subscriptions; preserve user-owned strategies/workspace.
- Never send a stop command merely because identity/account context changes.

### B. Runtime ownership and event authorization audit
- Inspect server runtime list/start/stop routes, auth derivation, runtime registry ownership, account ownership checks, WebSocket ticket and broadcaster channel filtering.
- Add regression tests for cross-user read/control denial and user-scoped realtime delivery where a gap is demonstrated.
- Preserve currently running runtimes on client logout/account switch. Do not alter runtime lifecycle policy or identity format without evidence and a separate approval.
- Never trust a client-supplied `userId` as authority.

### C. Per-user workspace persistence
- Persist and restore open strategy tabs, active tab, explorer visibility, Parameters/Properties inspector state, bottom dock visibility/tab, panel sizing, editor preferences, cursor and scroll position where practical.
- Restore only after authenticated identity is known; namespace by user and workspace/project. Use a versioned schema with validation and safe defaults.
- Keep workspace persistence separate from strategy document persistence, strategy saved parameter defaults, account configuration and runtime overrides.
- Start with local persistence only if existing app architecture has no appropriate user-preference API; document cross-device limitation. Do not add a DB migration or store secrets as part of this task.

### D. Monaco editor migration
- Replace CodeMirror only in `front_end_next` with Monaco Editor; lazy-load editor/worker code.
- Preserve current editor contract: strategy source, language, read-only/dirty handling, diagnostics/markers, save/validate flow and navigation to diagnostic locations.
- Remove CodeMirror dependencies only after all replacement imports are gone and build/tests pass.

### E. Strategies UX, notifications and engine health
- Replace routine compiler/save/validation inline cards with transient toast feedback.
- Keep bell feed limited to significant operational events; audit event producers and frontend mapping before suppressing anything.
- Remove redundant page/section headings and low-value counts; maintain accessible labels and keyboard operation.
- Add server/server-off icon indicator for engine health, with accessible tooltip/label. Keep socket connectivity independently observable where needed; do not conflate socket-connected with engine-healthy.

### F. Runtime start modal and override semantics
- Replace large inline start panel with a modal launched by Start Runtime / plus action.
- Populate account and strategy options from authoritative APIs; mode options must reflect server capability (LIVE currently disabled).
- Populate parameter controls from the strategy's schema and saved defaults; runtime override values are request-scoped and must not be persisted back to the strategy.
- Include timeframe, symbol, account and applicable account risk profile only where an authoritative contract exists. Do not invent risk controls or balances.
- Backend must validate account ownership, strategy ownership, mode capability and parameter schema at command time.

## Explicit non-goals / protected boundaries

- No change to strategy execution semantics, broker drivers, risk algorithms, ledger/accounting, market-data provider selection, backtest cutover or runtime identity format.
- No automatic stop/restart of runtimes on logout, user switch or account switch.
- No database migration or persistent server schema changes without a separately approved design and operational gate.
- No credentials, access tokens, secret settings or provider secrets in workspace persistence, browser storage, logs or notifications.
- No changes to legacy `front_end/`.
- No broad frontend rewrite or unrelated visual redesign.

## Dependencies and baseline

- Existing `front_end_next` authenticated session, account selection, ticketed realtime client and user-filtered runtime API.
- Existing Strategies authoring workspace and runtime panel.
- Existing authenticated runtime and account ownership contracts.
- Current known limitation: LIVE execution remains disabled by the engine; do not expose a LIVE start path.
- Repository guidance: `AGENTS.md`, `plans/ROADMAP.md`, `plans/AGENT_WORKFLOW.md`, `plans/decisions.md`, `plans/KNOWN_ISSUES.md`.

## Acceptance criteria

- [ ] Switching from User A to User B cannot display User A's account, strategy, runtime, form values, cached query data or realtime events — code-level isolation is implemented; authenticated two-user browser proof is pending.
- [x] User B cannot list, inspect, start, stop or receive events for User A's runtimes/accounts/strategies — backend tests cover user-filtered runtime listing, strategy source read scoping, start account ownership/session-derived identity, explicit stop owner+strategy checks, WebSocket ticket authentication and user-scoped event delivery.

- [ ] Switching account A1 to A2 under one user does not clear that user's strategies/workspace, but account-scoped data/forms/subscriptions are updated safely — query and form scoping implemented; authenticated browser proof remains.
- [x] Logging out or changing account/user does not send a stop command; an already-running runtime continues under its original owner/account.
- [x] A user's Strategies workspace restores independently when that same user returns on the same browser/device; another user never inherits it.
- [x] Workspace snapshot is versioned, validated, user-scoped, and contains no secrets or tokens.
- [x] Monaco replaces CodeMirror in `front_end_next`; editor behavior/diagnostics remain; CodeMirror dependencies are removed.
- [ ] Compiler/save/validation feedback is transient; bell notifications are limited to significant operational events — editor toast behavior is implemented; actual boot-failure and PAPER order-rejection events are now produced and user-scoped. Real broker-disconnect detection and post-boot runtime crash events remain blocked by missing authoritative connector/crash lifecycle hooks.
- [x] Strategies workspace chrome was reduced and redundant headings/counts removed; panel dimensions remain fixed because no resize controls exist yet.
- [x] Engine health indicator uses authoritative heartbeat/DB/worker evidence and refreshes independently from WebSocket status.
- [x] Runtime start modal supports schema-driven per-run parameter overrides without changing saved strategy defaults; backend validates ownership, supported mode and parameter schema.
- [x] `front_end_next` typecheck, production build and tests pass; focused backend explicit-stop regression passes. Browser identity acceptance remains open.
- [x] Plans, task handoff and known issues accurately record remaining unverified live/browser behavior.

## Verification approach

1. Unit tests for auth/session transitions, cache clearing/cancellation and workspace schema/migration.
2. Realtime tests proving old socket teardown and new identity subscription isolation.
3. Backend route/service tests proving owner scoping for runtime list/start/stop and account binding.
4. Component tests for account-scoped form reset, modal override isolation, toast vs bell routing.
5. Frontend `typecheck`, `test`, `build`; focused backend Jest suites.
6. Authenticated browser acceptance with two distinct test users and at least two accounts for one user. Verify a running User A runtime remains active while User B signs in and cannot see/control it.

## Risk and approval

- Risk: HIGH for identity/realtime and runtime authorization; MEDIUM for editor/workspace UX.
- Owen approved this bounded scope and immediate implementation on 2026-11-27. Protected changes (runtime identity/lifecycle, trading/risk/accounting contracts, DB migrations) remain excluded unless separately approved.
- If an existing backend authorization defect is found, fix only the directly required owner-check gap and add regression coverage. Stop for Owen if the fix requires changing a protected contract or lifecycle policy.

## Implementation log — 2026-11-27

### Identity/cache isolation slice

- [x] Confirmed the authoritative target is `corex/front_end_next`; legacy `front_end/` remains untouched.
- [x] Scoped user-owned TanStack Query keys by authenticated `userId` across Accounts, Overview, Strategies, Runtimes, Analysis and Settings. Existing prefix invalidations continue to work.
- [x] Scoped account-connection query cache by both account identity and authenticated user identity.
- [x] Added session request cancellation: replacing/clearing the access token rotates the session AbortController; every Axios request is composed with that session signal. Old in-flight requests are aborted rather than allowed to resolve into the next user's UI/cache.
- [x] Added tests proving session rotation aborts previous-session requests and preserves per-query cancellation.
- [x] Corrected workspace restore cancellation: a user snapshot is marked restored only after all valid open tabs have been reloaded. If the restore is interrupted by a data refresh, the next effect run can continue instead of permanently skipping the remaining tabs.
- [x] Persisted Monaco cursor line/column and scroll offsets per strategy tab in the versioned, user-namespaced workspace snapshot. Existing version-1 snapshots without editor state remain valid.
- [x] Persisted editor font size, minimap visibility and word-wrap preference per user; added compact editor settings controls.
- [x] Editor view state follows a strategy rename and is removed when its tab is closed; it is flushed on editor unmount and debounced while scrolling/typing.
- [x] Converted the Runtimes page start flow from an inline form to a dialog with account, strategy, PAPER mode, symbol, timeframe and schema-driven per-run parameter overrides. Overrides are sent with the start request and never written to saved strategy defaults.
- [x] Engine health icon now refreshes the authoritative heartbeat every five seconds and is separate from the WebSocket transport indicator.
- [x] Confirmed existing identity-boundary cleanup clears selected account, open strategy buffers, activity and realtime state without issuing runtime stop commands.
- [x] Fixed a backend ownership gap: explicit runtime stop targets are now resolved through RuntimeRegistry and must match both the authenticated user and requested strategy before termination.
- [x] Added a backend regression test proving a foreign user's runtime ID and a same-user/different-strategy runtime ID are both rejected, while the rightful owner can stop the runtime.
- [x] Confirmed sign-in success and sign-out both clear the QueryClient; the session token rotation now also cancels old requests.
- [x] Confirmed WebSocket upgrade rejects missing/invalid authentication; broadcaster routes user-scoped events only to matching user sockets; missing owner identity causes user-scoped event drops; status/feed runtime payloads are built per user.
- [x] Confirmed runtime list API filters `RuntimeRegistry` entries by authenticated `req.user.sub`; runtime start derives user from authenticated session and verifies account ownership/type/status; LIVE remains rejected.
- [x] Backend regression coverage now includes user-filtered runtime listing, user-scoped strategy reads/validation, account-owned runtime start, explicit stop owner+strategy validation, ticket authentication/revocation and user-scoped event routing.
- [x] Added authoritative `RUNTIME_FAILED` event emission when RuntimeLifecycle boot fails, carrying only safe error code plus user/account/runtime/strategy identity; the broadcaster routes it only to the owning user's runtime channel.
- [x] Added `ORDER_REJECTED` bus/WS contract and PAPER driver emission for broker-not-ready, invalid quantity, missing price, fill-simulation rejection and insufficient margin. Payloads include owner/account/runtime identity and a bounded reason code; emission failures never interrupt broker execution.
- [x] Added tests for failed-boot event metadata, PAPER order rejection metadata and cross-user WebSocket delivery isolation for runtime-failed and order-rejected events.
- [x] Kept routine `strategy_compiler` SYSTEM_ERROR events out of the notification bell; those failures remain in the Strategies transient validation/toast workflow. Other system errors remain visible as operational activity.

### Verification

- `npm run typecheck` — PASS after the editor preferences and Runtimes modal changes.
- `npm run test` — PASS, 49/49 frontend tests.
- Backend identity/ownership + operational-event regression suite — PASS, 115/115 across 8 Jest suites with `--forceExit`: user-scoped strategy/runtime read/start/stop, runtime list, authenticated WebSocket, failed runtime boot event, PAPER order rejection (including no false fill on rejection) and cross-user event routing. Jest still requires `--forceExit` because of existing open handles.
- Production build — PASS after the final notification changes: `node --max-old-space-size=4096 node_modules/vite/bin/vite.js build` (6m 52s). The plain `npm run build` hit the default 2 GB Node heap limit; the supported 4 GB invocation completes. Monaco and TypeScript worker chunks are large, documented in `plans/KNOWN_ISSUES.md`.
- Dev frontend `http://127.0.0.1:5174` — HTTP 200; engine `http://127.0.0.1:3000/ping` — HTTP 200 / PONG.
- Browser acceptance with two real users and two accounts — NOT YET RUN.
- Runtime stop authorization was tightened only for explicit runtime IDs; logout/account-switch behavior still never issues a stop. No DB migration was added. No legacy frontend file was changed.
- The currently responding engine process was deliberately not restarted after backend event-producer edits: a restart could interrupt live runtimes. Source and tests are ready, but the running engine will load these backend changes only after a controlled restart when Owen confirms a safe maintenance window.

### Remaining work

- Run authenticated browser acceptance with two distinct users and at least two accounts for one user. Verify User A's active runtime remains running after logout and while User B signs in; verify User B cannot see or control it.
- Verify account switching updates account-specific forms and selected-account views without clearing user-wide strategies/workspace. Realtime is currently user-scoped rather than account-subscribed; see `plans/KNOWN_ISSUES.md`.
- Activate the new runtime boot-failure and PAPER order-rejection producers after a controlled engine restart, only once active-runtime continuity is confirmed. Do not restart blindly.
- Add broker-disconnect notifications only after the real account broker connector has an authoritative connection lifecycle; current MetaApi connector is a structural skeleton.
- Add drag-resize handles and persist explorer/inspector/dock dimensions if the workspace is to support adjustable panels.
- Cross-device workspace sync is deferred; current validated persistence is per user on the same browser/device.
- Reduce Vite build memory or document the 4 GB heap requirement; the current default-heap build OOM is recorded in `plans/KNOWN_ISSUES.md`.
- Remove this temporary task file only after the remaining acceptance criteria pass, as Owen requested.

## Provider ownership slice — 2026-11-29

Owner-directed backend correction (see `plans/decisions.md`, entry dated 2026-11-29, and `plans/KNOWN_ISSUES.md` §49).

- [x] Added `engine/services/runtimeConnectionSelection.js`: explicit connection or the account's single active data connection; `DATA_CONNECTION_REQUIRED` / `DATA_CONNECTION_SELECTION_REQUIRED` otherwise; summary reads never decrypt credentials.
- [x] Enforced selection in the public `StrategyLoader.start` facade for PAPER/LIVE and passed the server-resolved `dataConnectionId` + `settingsVersion` into boot. Direct bootloader callers used by restore/recovery keep their existing contracts.
- [x] Retired the import-time `DataProviderFactory.setActive("twelvedata")` and the eagerly connected process-wide legacy provider. Providers are registered only; each runtime/job constructs an isolated instance.
- [x] Legacy missing-key logs now describe a connection instance without an injected account key, not an environment-variable dependency.
- [x] Restore refuses `LEGACY` rows (global provider retired) in addition to `UNRESOLVED`; `PINNED` rows restore with their exact version.
- [x] `runtimeService.startStrategy` preserves the machine-readable failure reason; `/start/:id` maps `DATA_CONNECTION_*` and `CONNECTION_*` to 400 instead of 500.
- [x] Stop auditing: `runtimeService.stopStrategy` and the loader stop boundary log strategy, user, source (`explicit` / `engine_internal`) and target runtimes. `/stop/:id` supplies the authenticated user and `api_explicit_stop` source.
- [x] Strategy-level ledger now passes `STOPPED`/`OFFLINE`/`ERROR`/`DISABLED` through `STAGED` before `ACTIVE`, eliminating the observed `STOPPED -> ACTIVE` `STATE_COLLISION`.
- [x] Added `listConnectionSummaries` to ConnectionsService (identity/version only) and a Jest `corex-accounts` module mapping.
- [x] Tests: new `engine/test/runtimeConnectionSelection.test.js` (9 cases) and `engine/test/strategyLoaderConnectionEnforcement.test.js` (4 cases); lifecycle persistence adds a legacy-restore refusal case; recovery `@data` mock updated for provider schema registration.

Verification (this slice):

- `runtimeConnectionSelection`, facade enforcement, runtime data connection, lifecycle persistence and start ownership — **5 suites / 27 tests PASS**.
- `connectionRuntimeResolver`, `connectorSettingsService`, `runtimeDesiredStateRepository`, `engine-warmup-dispatch` — PASS; `runtimeOwnership` — **43/43 PASS**.
- `paramParity`, `runtimeAccountIdentity`, `runtimeListRoute`, `runtimeServiceParams`, `strategyAuthoringRoutes` — PASS.
- `packages/corex-market-data` — 13/15 suites PASS (247/250); the 3 failures are pre-existing provider-evidence assertions in `ProviderPluginContract`/`ProviderPluginRegistry`, unrelated to provider selection.
- `test/engine-recovery.test.js` — 9/15 PASS; the 6 failures are pre-existing fixture drift (recovery options now include `accountId`; two manual starts omit a trading account; stale state-rule expectation; stop-request counter expectation after the runtime is already removed). They are recorded in `KNOWN_ISSUES` §40/§49 and are not caused by this slice.
- `test/liveSymbolBinding.test.js` — 4 failures, same pre-existing account-requirement drift (fixtures start without `accountId`).

Open dependency:

- No account currently has exactly one active data connection in the verified DB snapshots; after migration 036 all six runtime rows are `UNRESOLVED`. Owners must configure (or re-save) an account-owned data connection before PAPER starts succeed, and multi-connection accounts must send `dataConnectionId`.
- Multi-connection UI selection is not implemented; the backend rejects ambiguity rather than guessing. This is deliberate, not a frontend workaround.

## Handoff — 2026-11-27
Owner / agent: ChatGPT
Status: IN_PROGRESS
Branch: `engine/s0-safety-net` (existing dirty checkout; no new branch/worktree created)
Last verified commit: not inspected in this continuation
Files changed: `engine/strategyLoader.js`, `engine/core/runtime/RuntimeLifecycle.js`, `engine/services/broadcaster.js`, `config/constants.js`, `packages/corex-broker-contract/src/drivers/CoreXPaperDriver.js`, `test/runtimeOwnership.test.js`, `engine/test/runtimeAccountIdentity.test.js`, `engine/test/runtimeStartOwnership.test.js`, `engine/test/strategyAuthoringRoutes.test.js`, `engine/test/websocketEventContract.test.js`, `packages/corex-broker-contract/test/modes.test.js`, `front_end_next/src/app/App.tsx`, `front_end_next/src/core/api/http.ts`, new `front_end_next/src/core/api/sessionRequests.ts`, `front_end_next/src/app/App.tsx`, Accounts/Overview/Strategies/Runtimes/Analysis/Settings page query keys, Runtimes start dialog and per-run parameter overrides, Strategies workspace restore effect, workspace store/persistence, Monaco editor cursor/scroll/preferences, `front_end_next/src/styles.css`, `front_end_next/tests/session-isolation.test.mjs`, `front_end_next/tests/strategy-workspace.test.mjs`, `plans/KNOWN_ISSUES.md`, this task record and roadmap row
Completed: Identity-scoped query cache, account+user scoped connector cache, session request cancellation, per-user Monaco workspace/cursor/preferences persistence, Runtimes modal with per-run overrides, 5s engine-health indicator, runtime-stop owner/strategy guard, and backend ownership/event regression coverage.
Commands and test results: frontend typecheck PASS; frontend tests PASS (49/49); backend identity/ownership suite PASS (67/67 across 6 suites with `--forceExit`, including runtime list/read/start/stop and WebSocket user isolation); Vite production build PASS using a 4 GB Node heap; frontend preview HTTP 200 and engine /ping PONG.
Unverified items / limitations: Browser-level multi-user acceptance; authoritative broker-disconnect event (connector currently a skeleton); post-boot runtime crash event; drag-resizable panel dimensions; cross-device workspace sync; default-heap production build.
Decisions needed: none for the approved scope.
Blockers: no code blocker; browser identity acceptance requires two distinct test users and their account fixtures.
Exact next action: decide whether panel resizing is required in this task or defer it; schedule a controlled engine restart for the new backend event producers only after confirming runtime continuity; then complete authenticated two-user/two-account browser acceptance. Add broker-disconnect and post-boot crash events only when their authoritative lifecycle sources exist. Keep this task active until the agreed acceptance checks pass; only then remove this temporary task file as Owen requested.
May another agent continue? YES — only after checking the current branch/worktree and confirming single-writer ownership.
