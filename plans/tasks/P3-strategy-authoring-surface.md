# P3 — Strategy Authoring Surface

**Status:** IMPLEMENTATION COMPLETE — isolated P3-only changes and focused verification are complete on 2026-12-21. P3 remains IN PROGRESS as a roadmap workstream until its PR is reviewed and merged; D4 cleanup remains separately gated.
**Implementation:** Kilo Code initial migration; ChatGPT template/controller refinement
**Implementation commit evidence:** Template/controller/script ownership last changed in `f6e8f2d`; dedicated template contract suite is present in the repository baseline.
**Current checkout:** `C:\Users\SBUM\Desktop\corex\.worktrees\p3-authoring` on `fix/p3-strategy-authoring-surface-20261220`; clean isolated worktree based on current main snapshot `a4083cefa8f181d537bf5bcdef8ba0e28cee2305`.
**P3 PR:** https://github.com/ssemandaowen/corex_engine/pull/88 (OPEN, mergeable, not merged). Branch pushed 2026-12-21; the mixed R2/R3 checkout remains untouched.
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
| `packages/corex-strategy-engine/test/StrategyTemplate.test.js` | Dedicated 7-test generated-template contract and behavior suite |
| `plans/tasks/P3-strategy-authoring-surface.md` | This task file |

### Files Modified

| File | Change |
|------|--------|
| `engine/routes/strategyController.js` | Resolves the package template relative to the controller module and fails closed if the canonical template is missing; no invalid plain-class fallback |
| `scripts/validate-strategy.js` | `StrategyValidator` import repointed from `../utils/strategy/StrategyValidator` to `corex-strategy-engine` |
| `scripts/sync-strategy-manifest.js` | `StrategyManifest` import repointed from `@utils/strategy/StrategyManifest` to `corex-strategy-engine` |
| `packages/corex-strategy-engine/README.md` | Documents the canonical package-owned starter template and its dedicated contract suite |
| `test/strategyCompiler.moduleResolution.test.js` | Template path repointed to package template; compatibility assertions verify package `Strategy` identity and lifecycle hooks |
| `plans/ROADMAP.md` | P2→DONE (PR #82, `f71fdfc`); ENGINE-02B-P0-1→DONE (PR #66, `da7dfd63`); P3→IN PROGRESS |

### Files Removed

| File | Reason |
|------|--------|
| `utils/template.txt` | Legacy template removed — all consumers repointed to package-owned template; no duplicate template ownership |

### Tests Executed

| Suite | Command | Result |
|-------|---------|--------|
| `test/strategyCompiler.moduleResolution.test.js` + `packages/corex-strategy-engine/test/Strategy.test.js` | `jest --runInBand` | 12/12 tests passed after the template API refinement |
| `packages/corex-strategy-engine/test/StrategyTemplate.test.js` | `npm test -- --runInBand test/StrategyTemplate.test.js` | **PASS — 1 suite / 7 tests on 2026-12-20**; covers generated class, metadata, five hooks, warm-up, EMA crossover/crossunder, state, plots and marks |
| `test/strategyCompiler.moduleResolution.test.js` + `packages/corex-strategy-engine/test/StrategyTemplate.test.js` | `node ../../node_modules/jest/bin/jest.js --runInBand packages/corex-strategy-engine/test/StrategyTemplate.test.js test/strategyCompiler.moduleResolution.test.js` | **PASS — 2 suites / 12 tests on 2026-12-21**; package template behavior and compiler compatibility |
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

**Read-only before counts (from `plans/Audit/ENGINE-01A_legacy_strategy_removal_report.md`):**
- 1 `::demo` strategy row (`strategies.runtime_state` = `RUNNING`, stale)
- 1 `::demo` runtime row (`...::demo::BTC/USD::PAPER` = `STOPPED`, updated 2026-11-11T20:33:34Z)
- 1 orphan `ema_crossover` runtime row also identified

**Proposed deletion scope (requires D4 approval):** Delete the `::demo` strategy row and its associated runtime row. Before counts: 2 rows; After counts: 0 rows.

## Planning

| Item | Status |
|------|--------|
| Task file | `plans/tasks/P3-strategy-authoring-surface.md` — COMPLETE |
| Roadmap P2 row | Updated to DONE with PR #82 and merge SHA `f71fdfcfd7f2241c1d7ac337caff7916e7523c9b` |
| Roadmap ENGINE-02B-P0-1 row | Updated to DONE with PR #66 and merge SHA `da7dfd63f1c94c2d7657945ef91635f8808b9639` |
| Roadmap P3 row | IN PROGRESS; PR #88 OPEN and mergeable; compiler + template suites 2/12 PASS |
| Completed workstreams table | P2 and ENGINE-02B-P0-1 added with merge SHAs |
| Next workstream | P4 — repatriate `utils/strategy`; P5 remains the subsequent legacy deletion stage |

## Remaining Limitations

- PR #88 is open and mergeable; no GitHub Actions runs, commit statuses or submitted reviews were present at creation
- `::demo` deletion blocked on D4 approval
- `utils/BaseStrategy.js` deletion deferred to P5
- `utils/strategy/*` repatriation deferred to P4