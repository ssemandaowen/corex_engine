# Strategies Workspace — Closeout

**Date:** 2026-11-27
**Workspace:** `front_end_next/` (replacement console), engine routes under `engine/`
**Branch:** `engine/s0-safety-net` (large pre-existing dirty tree preserved)
**Authority:** CoreX engine + PostgreSQL remain the only source of truth. The frontend is not a validation or execution authority.

> **Correction (2026-12-12, R0):** This record says "CodeMirror 6"; the current editor is **Monaco** (`@monaco-editor/react` + `monaco-editor`). `front_end_next/` is **untracked** in the current worktree, so this closeout describes uncommitted work, not a committed baseline. The body below is preserved as a historical record. See `plans/reports/R0_STRATEGY_API_RECONCILIATION.md` (C-03, C-02).

---

## 1. Scope delivered

| Requirement | Status | Evidence |
|---|---|---|
| Strategy explorer: list, search, sort, create, open, context actions, saved-vs-open distinction | DONE | `StrategyExplorer.tsx`, `StrategiesPage.tsx`; `GET /api/strategies` |
| Multi-tab CodeMirror 6 editor with dirty tracking, unsaved-loss prevention, save, stale-update handling | DONE | `CodeEditor.tsx`, `StrategyTabs.tsx`, `workspace.ts`; `PUT /api/strategies/:id` with `baseUpdatedAt` |
| Parameters panel driven only by the engine-published schema | DONE | `ParametersPanel.tsx`, `params.ts`; `GET /:id/schema`, `PATCH /api/run/params/:id`, reset endpoint |
| Properties: identity, description, timestamps, schema/validation state | DONE | `PropertiesPanel.tsx`; `PATCH /:id/metadata`, `PATCH /:id/rename` |
| Diagnostics from the authoritative compiler with line/column navigation | DONE | `DiagnosticsPanel.tsx`; `POST /api/strategies/:id/validate`, 422 diagnostics from `PUT` |
| Runtime panel: real instances, PAPER start/stop/restart, events, definition-vs-runtime separation | DONE (live browser check open) | `RuntimePanel.tsx`; `/api/run/runtimes`, `/start`, `/stop`, `/restart` |
| Activity: real session events only, no fabricated history | DONE | `ActivityPanel.tsx`, `activity.ts`; app-root WS store |
| Create / rename / duplicate / delete with confirmation and backend-blocked explanations | DONE | `StrategiesPage.tsx` dialogs; routes above |
| React + TypeScript, TanStack Query, Zustand (UI-only), Zod boundaries, app-root WS singleton | DONE | No page socket, no polling loop added |

Not in scope and not changed: Backtests, Accounts, Settings, Overview, legacy `front_end/`, backend execution ownership, database schema/migrations.

---

## 2. Backend surface used (existing, no new execution path)

- `GET /api/strategies`, `GET /api/strategies/:id`, `GET /api/strategies/:id/code`
- `GET /api/strategies/:id/schema` → `{ status: OK | NO_PARAMS | COMPILE_ERROR, schema, error? }`
- `POST /api/strategies` (engine template), `POST /api/strategies/:id/duplicate`
- `POST /api/strategies/:id/validate` → authoritative dry run, no persistence; payload `{ valid, checkedSource: "unsaved", checkedAt, diagnostics, schema, symbols, metadata }`
- `PUT /api/strategies/:id` → validates before persisting; `422` returns compiler diagnostics; `409 STALE_STRATEGY` when `baseUpdatedAt` is behind
- `PATCH /api/strategies/:id/rename`, `PATCH /api/strategies/:id/metadata` (both bump `updated_at`)
- `DELETE /api/strategies/:id` → `403` while active/in-flight; deletes only the strategy row and runtime bindings
- `GET /api/run/runtimes`, `POST /api/run/start/:id` (PAPER only), `POST /api/run/stop/:id`, `POST /api/run/restart/:id`, `PATCH /api/run/params/:id`, `POST /api/run/params/:id/reset`

Backend authoring support added for this workspace (already in the working tree): `StrategyLoader.validateSource` (scanner + compiler, no persistence), schema-state compilation, metadata/rename revision returns, stale-write guard and focused route tests in `engine/test/strategyAuthoringRoutes.test.js`.

---

## 3. Operations verified by code and tests

- List loads from the engine; search/sort are client-side over the real list.
- Create uses the engine-owned template and opens the created strategy; the prompt stays open with the server error on failure.
- Open loads detail + schema in parallel; a `COMPILE_ERROR` schema state surfaces a real diagnostic, not a fabricated one. Re-opening an already open tab never overwrites unsaved edits.
- Editing marks the tab dirty. Save sends `updatedAt`; on `409` the tab shows a stale banner with **Reload server version** and an explicit **Overwrite with my buffer** action. Save is blocked while unresolved.
- Close-with-unsaved opens a three-way dialog (Save & close / Discard / Cancel); browser unload is guarded while any tab is dirty.
- Validate compiles the unsaved buffer; success is shown only after the backend verdict; diagnostics navigate to line/column in CodeMirror.
- Rename updates the tab identity and revision; duplicate copies only the saved definition (no runtime/history) and opens the copy.
- Delete requires confirmation, names the target, warns about unsaved tab content, and keeps the dialog open with the server’s reason when the engine blocks deletion.
- Parameters come from the published schema; local coercion gives fast feedback, the server remains authoritative; apply reports whether instances were hot-swapped or values persisted for next start; reset restores engine defaults.
- Description save updates both the description and `updatedAt` so the following source save is not falsely stale.
- Runtime start is PAPER-only against an active owned paper account; stop is per instance with inline confirmation; restart targets the strategy’s registered instances; a running strategy can start an additional symbol/mode instance.
- Saving source recompiles the definition in the engine but does not hot-swap an already running instance; the Runtime panel states that restarting instances is required to execute the new code. The save route’s response message was corrected to say this explicitly instead of claiming a hot swap.
- LIVE is rendered as an engine-disabled mode (`409 LIVE_EXECUTION_NOT_READY`); there is no LIVE start control. BACKTEST is directed to the Backtests workspace.

---

## 4. Honest verification record

Commands run from `front_end_next/` unless noted:

| Check | Command | Result |
|---|---|---|
| TypeScript | `npm run typecheck` | PASS |
| Frontend unit tests | `npm test` (`node --test tests/*.test.mjs`) | **42/42 PASS** |
| Production build | `npm run build` (`tsc --noEmit && vite build`) | PASS; `dist/` regenerated; CodeMirror split into vendor chunks (StrategiesPage 69 kB, core 371 kB, lezer 133 kB, lang 7 kB) — no size warning |
| Focused backend authoring tests | `npx jest --runInBand engine/test/strategyAuthoringRoutes.test.js` (repo root) | **9/9 PASS** |
| Adjacent strategy backend suites | `npx jest --runInBand test/strategySchemaRoute.test.js test/strategySchemaState.test.js test/strategyLifecyclePersistence.test.js` | **23/23 PASS** |

New test coverage: `front_end_next/tests/strategy-workspace.test.mjs` exercises the detail/validate/save/schema-state/mutation contracts, parameter defaults/coercion/validation, activity identity matching, and workspace state transitions (open never clobbers, close selection, save revision clearing, stale conflict survives validation, empty schema replacement, rename remap, metadata revision, reload reset).

`front_end_next/vite.config.ts` now splits CodeMirror into `codemirror-core`, `codemirror-lezer` and `codemirror-lang` vendor chunks. This removes the previous >500 kB route warning (StrategiesPage is 69 kB) and keeps the editor runtime cacheable; the chunk graph is acyclic.

### Browser verification — NOT performed

No engine process was started and no authenticated browser session, screenshot review or click-through was executed for this closeout. Claims in this document are limited to compiled code, automated tests and the recorded API contracts. Authenticated browser acceptance remains open.

Why the browser pass was not performed: the engine and Vite ports were not listening, no authenticated session was available, and `index.js` runs `db/migrate.js` during bootstrap (`index.js:129`). Pending migrations 032–035 are documented as unapplied, so starting the engine would implicitly apply them; that requires explicit authorization and was not done. The stack can be started and the acceptance list above executed once migrations and a sign-in method are approved.

### Pre-existing failures / baselines (not caused or hidden by this work)

- `engine/test/runtimeOwnership.test.js` fails with `accountId is required for PAPER/LIVE reservations` from `RuntimeRegistry.reserve`. Pre-existing; left untouched.
- Realtime activity is session-only: the app-root WebSocket has no durable replay, so Activity and Runtime event lists start empty after a reload and state that explicitly.

---

## 5. Files changed

Backend (authoring support, from this workstream):
- `engine/strategyLoader.js` — authoritative `validateSource`, schema-state compilation, parameter persistence helpers
- `engine/routes/strategyController.js` — validate route, stale-write guard, rename/metadata revision returns
- `engine/test/strategyAuthoringRoutes.test.js` — focused route tests

Frontend (`front_end_next/`):
- `src/core/contracts/strategies.ts` — detail/validate/save/schema-state/mutation/diagnostics schemas
- `src/core/api/strategies.ts`, `src/core/api/runtimes.ts`, `src/core/api/http.ts` — typed calls and error mapping
- `src/core/ui/dialogs.tsx` — three-way unsaved-changes dialog
- `src/features/strategies/pages/StrategiesPage.tsx` — workspace orchestration
- `src/features/strategies/components/` — `StrategyExplorer.tsx` (open-state marker), `StrategyTabs.tsx`, `CodeEditor.tsx`, `ParametersPanel.tsx`, `PropertiesPanel.tsx`, `DiagnosticsPanel.tsx`, `RuntimePanel.tsx`, `ActivityPanel.tsx`
- `src/features/strategies/state/workspace.ts` — document/tab/dock/diagnostics/stale state
- `src/features/strategies/lib/params.ts`, `lib/activity.ts` — schema coercion and event identity helpers
- `src/styles.css` — IDE layout, panels, dock, responsive breakpoints
- `vite.config.ts` — CodeMirror vendor-chunk splitting
- `tests/strategy-workspace.test.mjs` — new tests

No changes were made to legacy `front_end/` (verified by modification time: no files touched there on 2026-11-27). No migration was created, applied or reverted. No commit, push, reset, clean or branch operation was performed. No credentials were added or displayed.

---

## 6. Run commands

```bash
# from the repository root
npm run dev            # engine/API (only when you intend to verify live)

# from front_end_next/
npm install
npm run typecheck
npm test
npm run build
npm run dev            # Vite console

# focused backend authoring tests (repository root)
npx jest --runInBand engine/test/strategyAuthoringRoutes.test.js
```

---

## 7. Remaining work / follow-ups

1. Start the engine, sign in, and run authenticated browser acceptance for: create → edit → validate → save → reload; stale conflict; rename; duplicate; blocked delete; PAPER start/stop/restart with live events; reconnect after network loss.
2. CodeMirror is split into vendor chunks; keep the split acyclic if the editor dependency set changes.
3. Durable activity/history is owned by the backend; do not synthesize replay in the UI. If product needs historical runtime events, add a server read model first.
4. Keep LIVE disabled until the engine exposes an account-bound broker adapter and an approved execution authority.
