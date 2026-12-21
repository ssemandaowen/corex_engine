# STAGE-1 — Dataset upload multipart transport

Status: REVIEW — replacement PR #87 is OPEN and mergeable. PR #79 was closed as superseded on 2026-12-21.
Owner: Owen Ssemanda (product owner); ChatGPT assisting implementation
Branch: `fix/stage1-multipart-repair-20261220`
Base: current GitHub main snapshot `a4083cefa8f181d537bf5bcdef8ba0e28cee2305`
Started: 2026-11-20; isolated repair prepared 2026-12-20
Pull request: https://github.com/ssemandaowen/corex_engine/pull/87 (OPEN; not merged). Supersedes PR #79, closed 2026-12-21.
Scope: Correct multipart request handling in the real frontend Axios client and add a regression test that imports the actual exported client instance.

## Problem and evidence

`front_end/src/api/client.ts` previously configured a default `Content-Type: application/json` header on the shared Axios instance. `front_end/src/api/backtest.ts` sends a browser `FormData` object to `/api/backtest/uploads`. Axios's request transform can convert FormData to JSON when that forced JSON header is present, before the browser XHR adapter can clear the header.

## Implementation

- Removed the global forced JSON content type from `front_end/src/api/client.ts`. Axios's normal request transformation still assigns JSON content type for ordinary object payloads, while FormData remains FormData so the browser can generate the multipart boundary.
- Added `test/multipart-upload-fix.test.js`. It loads the actual exported client through Vite SSR and exercises Axios's actual XHR adapter with a browser-like environment and captured XMLHttpRequest.
- The test includes a regression control: it temporarily reinstates the old forced JSON header and verifies FormData becomes a JSON string with `application/json`; it then verifies the corrected client sends FormData with no explicit Content-Type and still sends ordinary JSON with `application/json`.
- No upload route, Multer, API contract, authentication, or unrelated source code was changed.

## Acceptance criteria

1. Regression test imports the actual default export from `front_end/src/api/client.ts`: PASS.
2. Test detects the old forced-JSON behavior: PASS.
3. Corrected FormData request remains FormData with no explicit Content-Type, while ordinary JSON retains `application/json`: PASS.
4. Targeted Jest execution: PASS — 1 suite, 1 test.
5. Frontend production build: PASS — 2,757 modules transformed and build completed. Vite emitted its existing large-chunk advisory (main JS chunk 1,418.53 kB, gzip 402.68 kB); this is not a build failure and is outside STAGE-1 scope.
6. The isolated repair branch contains the STAGE-1 source, real-client regression test, minimal Jest workflow, planning records and bounded CI reliability follow-ups. The two follow-ups are limited to Jest process exit and a test-only timing-stability improvement; no production indicator code is changed. The pre-existing modified `front_end/package-lock.json` is excluded and untouched.

## Verification

- PASS — `node --check test/multipart-upload-fix.test.js`.
- PASS — `npm test -- --runInBand test/multipart-upload-fix.test.js`: 1 suite / 1 test.
- PASS — `npm run build` from `front_end`: Vite production build completed.
- Dependency repair: initial `npm ci` failed with Windows `EPERM` while removing `node_modules/@inquirer/core/node_modules/signal-exit/dist/mjs`. `npm install --prefer-offline --ignore-scripts --no-audit --no-fund` completed in both root and frontend but did not restore missing package files. The isolated worktree's missing package contents were then restored by copying same-version packages from the existing main worktree into `node_modules` only: `@babel/types@7.28.6`, `lucide-react@0.546.0`, `recharts@3.9.2`, `es-toolkit@1.49.0`, and `victory-vendor@37.3.6`. No package manifest or lockfile changes were included.
- `git diff --check` and `node --check` both passed before commit.
- The pre-existing modified `front_end/package-lock.json` was not staged or committed.
- 2026-12-20 isolated-source verification: the multipart regression harness passed 1 suite / 1 test using a temporary dependency-reuse wrapper that loaded Vite from the existing main-worktree `front_end/node_modules` while loading `client.ts` from this clean branch. Direct execution from this worktree could not resolve Vite because no dependencies are installed here. No package installation or build was performed.
- 2026-12-20: `node --check test/multipart-upload-fix.test.js` PASS; `git diff --check` PASS.

## Review follow-up — 2026-12-21

- Frontend source search found no `JSON.stringify(...)` HTTP request bodies. The matches are WebSocket payload serialization and `localStorage` persistence; no string-body Axios caller was found in `front_end/src`.
- Added `.github/workflows/jest.yml`. On pull requests and pushes to `main`, CI uses Node 22, runs clean `npm ci` installs for both the engine root and `front_end`, then runs the existing full Jest suite with `--runInBand --forceExit`. The temporary `--forceExit` is required because run `50747128917` passed all 69 suites / 774 tests but Jest did not exit due to open async handles; the separate diagnosis is tracked in `plans/KNOWN_ISSUES.md` §12. No production build is added.
- The earlier Windows `npm ci` attempt failed with `EPERM`, and the local regression run reused repaired dependencies. A fresh direct Jest run in this isolated worktree also cannot resolve Vite because this worktree has no `front_end/node_modules`; that is an environment limitation, not a passing test. The workflow provisions frontend dependencies before testing.
- The first clean GitHub run proved both installs succeed and all 774 tests pass, but it ended `cancelled` because Jest kept asynchronous handles alive after the suite. The log explicitly reports the process did not exit one second after completion; the job was cancelled at 20 minutes. The workflow now uses `--forceExit` temporarily; the open-handle cleanup remains a separate tracked issue.
- Local full-suite retry with `--forceExit` exited after 129.475 seconds: 68 suites / 773 tests passed; the single failure was this branch's multipart harness unable to resolve Vite because `front_end/node_modules` is absent in the isolated worktree. This is an isolated local dependency-path limitation, not a clean-install result. The new clean GitHub run is the authoritative check.
- Kilo Code Review check is `action_required` because its output reports insufficient credits; no automated review ran. Graphify is `neutral` because its workspace was paused for inactivity; it is non-blocking. No review approval or credit action was performed.
- The first rerun with `--forceExit` completed promptly but exposed one timing-sensitive benchmark failure in `test/IncrementalIndicators.test.js`: 68 suites / 773 tests passed; its single 10,000-update sample measured the large-history case at 3.13x the small-history case against a 3.0x threshold. This was measurement noise in a one-shot wall-clock benchmark, not a production indicator failure.
- Stabilized that test only: use a separate warm-up, measure 100,000 updates per sample, take five samples per history size, alternate sample order, and compare medians. No indicator implementation code changed. The revised `IncrementalIndicators.test.js` suite passed five consecutive local runs (5/5 tests each).
- **PASS — third clean GitHub Actions run `50752445007` on head `1043d442b74ac8e8a9c8c17596501b61393ce00f`:** both clean dependency installs succeeded; Jest passed 69 suites / 774 tests in 13.723 seconds; job conclusion SUCCESS.
- The green run uses the temporary `--forceExit` mitigation. Jest still prints its open-handle advisory, so the underlying asynchronous teardown issue remains tracked in `plans/KNOWN_ISSUES.md` §12 and is not represented as fixed.
- PR #87 remains OPEN and unmerged. No submitted GitHub reviews or review threads were present as of 2026-12-21; Kilo's review check did not run because of insufficient credits, and Graphify was neutral due its paused workspace. Independent review remains required.
- Removed the obsolete PR #79 handoff above. PR #79 was superseded and closed; PR #87 is the active replacement.
- The fake XMLHttpRequest captures the browser adapter's request headers/body and does not make a network request to the CoreX upload endpoint. Full backend upload integration remains outside this bounded regression task.
