# P3 — Strategy Authoring Surface

**Status:** DONE — PR #88 was squash-merged on 2026-12-21 as `fb1c2ede87f7878ab88c20ab3dbb002d71aaccde`. P3 implementation is complete; D4 `::demo` and orphan-runtime inspection/deletion remain separately gated and were not performed.
**Implementation:** Kilo Code initial migration; ChatGPT template/controller refinement
**Implementation commit evidence:** Template/controller/script ownership last changed in `f6e8f2d`; dedicated template contract suite is present in the repository baseline.
**Implementation checkout at PR review:** `C:\Users\SBUM\Desktop\corex\.worktrees\p3-authoring` on `fix/p3-strategy-authoring-surface-20261220`; isolated from the preserved R2/R3 checkout and originally based on `main` snapshot `a4083cefa8f181d537bf5bcdef8ba0e28cee2305`. The final documentation closeout is recorded separately on `docs/corex-closeout-20261221`.
**P3 PR:** https://github.com/ssemandaowen/corex_engine/pull/88 (MERGED 2026-12-21; squash merge `fb1c2ede87f7878ab88c20ab3dbb002d71aaccde`). Updated branch head `ba513271add58ab58ecd535374e8e0b13c9848a9` includes PR #87 merge `8386a433a0a810070b23ee033b4d1f3a4a36c3cf`; the mixed R2/R3 checkout remains untouched.
**Started:** 2026-11-22
**Implementation completed:** 2026-11-23; **isolated and re-verified:** 2026-12-21
**Dependencies:** P2 DONE (PR #82, merged `f71fdfcfd7f2241c1d7ac337caff7916e7523c9b`), P1 DONE, B3 DONE
**Roadmap:** `plans/ROADMAP.md`, P3
**Checkout:** `C:\Users\SBUM\Desktop\corex\.worktrees\p3-authoring` on `fix/p3-strategy-authoring-surface-20261220`; isolated from the preserved R2/R3 working checkout.

## Implementation Summary

### Files Created

| File | Purpose |
|------|---------|
| `packages/corex-strategy-engine/src/strategyTemplate.txt` | Package-owned authoring template with typed static params, declarative EMA indicators, `onStart`/`onBar`/`onTick`/`onFill`/`onStop`, context guards, plots, marks and order helpers |
| `packages/corex-strategy-engine/test/StrategyTemplate.test.js` | Dedicated generated-template contract and behavior suite |
| `engine/routes/strategyName.js` | Acorn-backed validator that accepts only simple JavaScript class identifiers and rejects reserved words |
| `test/strategy-name-validation.test.js` | Regression coverage for valid, invalid, reserved and injection-shaped strategy names |
| `plans/tasks/P3-strategy-authoring-surface.md` | This task file |

### Files Modified

| File | Change |
|------|--------|
| `engine/routes/strategyController.js` | Resolves the package template relative to the controller module, fails closed if the canonical template is missing, and validates the normalized name before substituting it into a generated class identifier |
| `scripts/validate-strategy.js` | `StrategyValidator` import repointed from `../utils/strategy/StrategyValidator` to `corex-strategy-engine` |
| `scripts/sync-strategy-manifest.js` | `StrategyManifest` import repointed from `@utils/strategy/StrategyManifest` to `corex-strategy-engine` |
| `packages/corex-strategy-engine/README.md` | Documents the canonical package-owned starter template and its dedicated contract suite |
| `test/strategyCompiler.moduleResolution.test.js` | Template path repointed to package template; compatibility assertions verify package `Strategy` identity and lifecycle hooks |
| `plans/ROADMAP.md` | P2→DONE (PR #82, `f71fdfc`); ENGINE-02B-P0-1→DONE (PR #66, `da7dfd63`); P3→DONE (PR #88, `fb1c2ede`) |

### Files Removed

| File | Reason |
|------|--------|
| `utils/template.txt` | Legacy template removed — all consumers repointed to package-owned template; no duplicate template ownership |

### Tests Executed

| Suite | Command | Result |
|-------|---------|--------|
| `test/strategyCompiler.moduleResolution.test.js` + `packages/corex-strategy-engine/test/Strategy.test.js` | `jest --runInBand` | 12/12 tests passed after the template API refinement |
| `packages/corex-strategy-engine/test/StrategyTemplate.test.js` | `npm test -- --runInBand test/StrategyTemplate.test.js` | **PASS — 1 suite / 7 tests on 2026-12-20**; covers generated class, metadata, five hooks, warm-up, EMA crossover/crossunder, state, plots and marks |
| `test/strategyCompiler.moduleResolution.test.js` + `packages/corex-strategy-engine/test/StrategyTemplate.test.js` + `test/strategy-name-validation.test.js` | `node ../../node_modules/jest/bin/jest.js --runInBand packages/corex-strategy-engine/test/StrategyTemplate.test.js test/strategyCompiler.moduleResolution.test.js test/strategy-name-validation.test.js` | **PASS — 3 suites / 26 tests on 2026-12-21**; package template behavior, compiler compatibility and identifier validation |
| `test/strategy-name-validation.test.js` | `node ../../node_modules/jest/bin/jest.js --runInBand test/strategy-name-validation.test.js` | PASS — included in the 2026-12-21 focused run; all 14 identifier cases passed. |
| Generated-template smoke validation | In-memory template substitution + public `StrategyValidator.validate()` | Pass — package inheritance, schema/indicators and all five lifecycle hooks verified (historical run) |
| `packages/corex-strategy-engine` | `jest packages/corex-strategy-engine` | 12 suites / 125 tests passed |
| `node --check` on all modified `.js` files | — | Pass on 2026-12-21 (controller, both scripts, compiler test) |
| `git diff --check` | — | Pass on 2026-12-21 (no whitespace issues) |

### Acceptance Criteria Verification

| # | Criterion | Status |
|---|-----------|--------|
| 1 | Template exists in `packages/corex-strategy-engine/src/` extending package `Strategy` | ✅ `strategyTemplate.txt` extends `Strategy` |
| 2 | Template uses actual `onBar(ctx, bar)` / `onTick(ctx, tick)` hook signatures | ✅ Matches Strategy hook dispatch |
| 3 | `strategyController.js` resolves the package template independently of process cwd and fails closed if missing | ✅ Module-relative path; no non-Strategy fallback |
| 4 | `validate-strategy.js` imports `StrategyValidator` from `corex-strategy-engine` | ✅ Import repointed |
| 5 | `sync-strategy-manifest.js` imports `StrategyManifest` from `corex-strategy-engine` | ✅ Import repointed |
| 6 | Template compiles and strategy package regression tests pass | ✅ Compiler/template compatibility 5/5 plus dedicated template contract/behavior suite 7/7 on 2026-12-20 |
| 7 | `node --check` passes on all modified JS files | ✅ Pass |
| 8 | `git diff --check` passes | ✅ Pass |
| 9 | No duplicate template ownership | ✅ `utils/template.txt` removed |
| 10 | Generated template validates against package Strategy and current lifecycle | ✅ Dedicated behavior suite verifies lifecycle hooks, warm-up, EMA entry/exit, state, plots and marks; 7/7 pass on 2026-12-20 |
| 11 | Strategy names are safe JavaScript class identifiers before template substitution | ✅ Acorn-backed helper suite PASS — 14 cases covering simple identifiers, reserved words, malformed names and injection-shaped values; controller validates before template substitution |

## Scope Compliance

| Boundary | Status |
|----------|--------|
| `utils/BaseStrategy.js` | Preserved — deletion is P5 |
| `utils/strategy/*` | Preserved — repatriation is P4 |
| `StrategyContract` | Preserved — deletion is P5 |
| Backtesting | Not touched — extraction is P7 |
| Broker/execution | Not touched |
| Broad `utils/` cleanup | Not performed |

## D4 — `::demo` Deletion Status

**Not executed.** D4 approval not granted. The `::demo` strategy row (`8bb1780d-977e-4075-8525-312035860760::demo`) and its runtime row remain untouched.

**Historical read-only before counts (audit date 2026-11-11; stale and not suitable for approval):**
- 1 `::demo` strategy row (`strategies.runtime_state` = `RUNNING`, stale in that audit)
- 1 `::demo` runtime row (`...::demo::BTC/USD::PAPER` = `STOPPED`, updated 2026-11-11T20:33:34Z)
- 1 orphan `ema_crossover` runtime row also identified

**Required before any future D4 decision:** Re-run read-only counts immediately before approval, query every `strategy_runtimes` row for the identified user (`8bb1780d-977e-4075-8525-312035860760`), inspect all rows currently marked `ACTIVE`, and reconcile the phantom Rapid runtime. No count or runtime inspection was run in this follow-up, and no database rows were read or changed. Do not infer current state from the 2026-11-11 report.

**Proposed deletion scope (still requires separate explicit D4 approval):** No deletion is authorized by this task update. Reconfirm exact target rows and before/after counts after the current-state audit; do not assume the historical two-row scope is complete or safe.

## Planning

| Item | Status |
|------|--------|
| Task file | `plans/tasks/P3-strategy-authoring-surface.md` — COMPLETE |
| Roadmap P2 row | Updated to DONE with PR #82 and merge SHA `f71fdfcfd7f2241c1d7ac337caff7916e7523c9b` |
| Roadmap ENGINE-02B-P0-1 row | Updated to DONE with PR #66 and merge SHA `da7dfd63f1c94c2d7657945ef91635f8808b9639` |
| Roadmap P3 row | DONE; PR #88 merged as `fb1c2ede87f7878ab88c20ab3dbb002d71aaccde`; D4 remains separately blocked |
| Completed workstreams table | P2 (#82), ENGINE-02B-P0-1 (#66), STAGE-1 (#87) and P3 (#88) reconciled with verified merge SHAs |
| Next implementation priority | PAPER-01 is NEXT and now unblocked by merged PRs #87 and #88; P4 remains LATER cleanup |

## Review follow-up — 2026-12-21

- Starter template quantity changed from 1 to 0.001. This is a conservative starter default, not a risk guarantee; users must still size against account equity, instrument contract rules and their own risk limits.
- Added Acorn-backed validation of the normalized name before it is substituted into the generated `class` declaration. The validation accepts simple JavaScript identifiers and rejects reserved words / invalid syntax.
- Added `test/strategy-name-validation.test.js`; included in the focused 2026-12-21 run, which passed 3 suites / 26 tests.
- Corrected the roadmap P0-1 record: PR #66 is CLOSED and MERGED as `da7dfd63f1c94c2d7657945ef91635f8808b9639`; this is verified from GitHub, not inferred from the old task record.
- PAPER-01 is recorded as the next implementation priority now that PR #87 and #88 have merged. P4 remains LATER cleanup.

## Final local verification — 2026-12-21

- Clean dependency install: `npm ci` completed successfully in the isolated P3 worktree using its existing lockfile; no package manifest or lockfile edits resulted.
- Fresh focused verification using the direct Jest CLI: **3 suites / 26 tests passed** (`StrategyTemplate.test.js`, `strategyCompiler.moduleResolution.test.js`, `strategy-name-validation.test.js`).
- Fresh full-repository run using the direct Jest CLI: **69 suites passed, 1 failed; 793 tests passed, 1 failed (70 suites / 794 tests total)**. The sole failure was the unchanged `packages/corex-gateway/test/socketx.test.js` rate-limit case (`over-rate-limit gets RATE_LIMITED`, expected at least one rejection, received none). That same file passes independently (**22/22 tests**). The failure appears order-dependent in the full run; its cause is not established and it is not a P3 changed file. No SocketX code or tests were changed as part of P3.
- All P3-focused tests passed. The earlier local full-suite run had one SocketX rate-limit failure that passed in the 22/22 standalone suite; it did not reproduce in the clean CI run on the updated base (71/71 suites and 795/795 tests passed). The pre-merge local ordering result remains historical evidence; no SocketX code or tests were changed in P3.
- After PR #87 merged, PR #88 was updated with the new `main` and triggered clean CI run `50877279746` on head `ba513271add58ab58ecd535374e8e0b13c9848a9`; both clean npm ci steps succeeded and all 71 suites / 795 tests passed. Post-merge main run `50877588858` also passed 71 suites / 795 tests.

## Remaining Limitations

- PR #88 is merged; clean CI run `50877279746` passed 71 suites / 795 tests on the updated base. A technical review comment was recorded; GitHub rejected APPROVE because the connected account was the PR author, so no independent human approval is claimed. Kilo did not run due insufficient credits and Graphify was paused. The shared Jest workflow is active on `main` and has run successfully for PR #88 on the updated base; the result is recorded above.
- `::demo` deletion remains blocked on D4 approval. The prior counts are from 2026-11-11 and are stale; re-run read-only counts and inspect all current `ACTIVE` runtime rows for the identified user before any future deletion proposal.
- `utils/BaseStrategy.js` deletion deferred to P5
- `utils/strategy/*` repatriation deferred to P4