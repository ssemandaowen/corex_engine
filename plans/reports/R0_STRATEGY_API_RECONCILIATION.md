# R0 — Strategy API Architectural Reconciliation

**Date:** 2026-12-12
**Phase:** R0 (approved by Owen)
**Status:** EVIDENCE COMPLETE — no implementation or deletion authorized
**Inputs:** `plans/reports/STRATEGY_API_STANDARDIZATION_RESEARCH.md` (Qoder investigation, preserved); OpenCode investigation referenced by Owen (not present in this repository)
**Output authority:** This record reconciles the baseline. It does not itself define the target API. That is `plans/architecture/STRATEGY_API_TARGET_ARCHITECTURE.md` (R1).

---

## 1. Purpose

Owen approved R0 architectural reconciliation and R1 contract design, with four constraints:

1. Do not authorize broad legacy deletion yet.
2. Do not introduce new strategy methods until the existing surface is reconciled.
3. Treat runtime correctness and security findings as explicit acceptance requirements.
4. Preserve both research reports and their evidence.

R0 answers one question: **what is actually true in this checkout, and which records are stale?** It separates verified code facts from roadmap claims, documentation claims and uncommitted work so that R1 can specify a contract without inheriting contradictions.

---

## 2. Verified baseline

| Fact | Value | Evidence |
|---|---|---|
| Repository | `github.com/ssemandaowen/corex_engine` | `git remote -v` |
| Working branch | `engine/s0-safety-net` | `git rev-parse --abbrev-ref HEAD` |
| HEAD | `de33ad8` (`feat(market-data): add provider plugins and runtime isolation`) | `git rev-parse --short HEAD` |
| `origin/main` | `a4083ce` (`docs(backtest): record BT-0c GitHub Actions setup`) | `git rev-parse --short origin/main` |
| Merge base | `1f39d1f` (B3 merge) | `git merge-base HEAD origin/main` |
| Divergence | `origin/main` has 5 commits not on HEAD; HEAD has 3 commits not on `origin/main` | `git rev-list --left-right --count origin/main...HEAD` |
| Worktree | **255 dirty entries**: 15 deletions, 135 modifications, 105 untracked | `git status --porcelain` |
| Legacy strategy paths on HEAD | **0** | `git ls-tree -r --name-only HEAD` |
| Legacy strategy paths on `origin/main` | **19** | `git ls-tree -r --name-only origin/main` |

### 2.1 Branch-only commits

- `de33ad8` — market-data provider plugins and runtime isolation.
- `f3baf97` — strategy-engine reference verification closeout.
- `bf622bf` — mixed snapshot checkpoint (engine, strategy, provider).

### 2.2 `origin/main`-only commits

- `f71fdfc` — P2: retire `StrategyContract` from the canonical Strategy path.
- `2c10e53` — reverse D7 and schedule `corex-backtest`.
- `540a11e`, `3be5686`, `a4083ce` — BT-0c baseline/GitHub Actions records.

The branch and `origin/main` have diverged in both directions. R0 did not merge, rebase, stash or clean anything.

### 2.3 Legacy paths absent on HEAD, present on `origin/main`

`origin/main` still contains 19 files under the legacy strategy path:

- `utils/BaseStrategy.js`
- `utils/DeclarativeStrategy.js`
- `engine/core/strategy/StrategyContract.js`
- 16 files under `utils/strategy/` (data manager, indicators, position, validator, manifest, signal/runtime helpers, introspection, rule chain, SoA store, dev helpers, param utils, index)

HEAD (`engine/s0-safety-net`) contains none of these paths. The deletion is committed on the working branch but is **not merged to `origin/main`** and has no recorded acceptance evidence.

### 2.4 Evidence-scope caveat (important)

The research report describes the **working tree on 2026-12-12**, not necessarily HEAD `de33ad8`:

- `packages/corex-strategy-engine/src/Strategy.js` — **modified** vs HEAD (27 insertions, 8 deletions).
- `engine/core/runtime/RuntimeLifecycle.js` — **modified** vs HEAD (93 insertions, 22 deletions).
- `engine/core/runtime/RuntimeRegistry.js`, `SymbolBinder.js`, `engine/routes/strategyController.js`, `engine/server.js` — modified.
- `packages/corex-strategy-engine/src/validation/StrategyManifest.js` — clean vs HEAD.
- `front_end_next/` — **entirely untracked**; every frontend finding describes uncommitted work.
- `packages/corex-strategy-engine/docs/AUTHORING_GUIDE.md` — untracked.

Consequences:

1. Runtime findings were re-confirmed in the worktree (for example, the warmup failure path still reads boot-scoped `dataConnectionSnapshot` inside a class method, and hook shadowing still exists), but their presence in HEAD is **not established** for modified files.
2. No R0 statement may be used as proof that a defect exists on `origin/main`.
3. R1 must treat worktree behavior as evidence, not authority.

---

## 3. Conflict register

| ID | Conflict | Evidence | Classification | R0 resolution |
|---|---|---|---|---|
| C-01 | Roadmap says P4/P5 are `LATER`, but the working branch already deletes the legacy strategy path. | Roadmap rows 9–10; HEAD has 0 legacy paths; `origin/main` has 19. | Record vs branch divergence | Keep P4/P5 `LATER`. The branch deletion is **unaccepted, unmerged work**, not completion. Do not mark DONE, do not merge, do not delete further. Acceptance requires a PR plus proof that every stored strategy still compiles. |
| C-02 | P3 is `IN PROGRESS` with "main checkout", but the checkout is `engine/s0-safety-net` with a 255-entry dirty worktree, and the template/docs work is partly untracked. | `git status`; untracked `AUTHORING_GUIDE.md`; modified `Strategy.js`. | Record vs branch/working state | Keep P3 `IN PROGRESS`. Its evidence is not yet attributable to a committed PR. No status change without commit/PR evidence. |
| C-03 | Strategies closeout record claims "CodeMirror 6"; the actual editor is Monaco. | `front_end_next/package.json` (`@monaco-editor/react ^4.7.0`, `monaco-editor ^0.58.0`); `CodeEditor.tsx` imports Monaco. | Stale record | Correction note added to the closeout record. Body preserved as history. |
| C-04 | Package `AGENTS.md` cites `plans/Audit/worker-pool-cost-scaling-analysis.md` as the source of ~2,370x latency and ~40 MB memory figures. | File does not exist in the worktree and has no Git history. | Missing evidence | Citation marked unverified in the package guidance. The figures may not be cited as evidence until the artifact is restored. |
| C-05 | Package `AGENTS.md` says the worker mechanism is "fully implemented and functional", while also recording an unresolved dual registry and no end-to-end verification. | `engine/workers/strategyWorker.js` private `activeStrategies` map vs `RuntimeRegistry`; no live call path. | Internal contradiction / unverified claim | Marked unverified. Worker path must remain unwired until the dual registry and SEC-01 threat model are resolved. |
| C-06 | Two research reports are cited, but only the Qoder report exists in the repository. | `plans/reports/` contains only `STRATEGY_API_STANDARDIZATION_RESEARCH.md`; no OpenCode file. | Missing evidence artifact | Qoder report preserved unchanged. OpenCode report recorded as external evidence; recommend committing it under `plans/reports/`. Do not reconstruct it from memory. |
| C-07 | Hand-written manifest/validator/compiler describe different surfaces. | 40 manifest entries: 23 truthful, 11 absent, 6 wrong-owner/signature; `next` phantom; validator requires nonexistent `safeRule` and literal `isWarmedUp()`; editor has no CoreX completion. | Duplicated contracts | R1 replaces all four descriptions with one generated contract source. Until then, no consumer may treat any single description as authoritative. |
| C-08 | Manifest route was reported as unauthenticated in one audit; the mounted route is auth-guarded. | `engine/server.js:63` mounts `/api/strategies` behind `authGuard`. | Audit error | Corrected in research Appendix C. R1 must preserve authentication. |
| C-09 | P2 is recorded DONE via merged PR #82 on `origin/main`, but the merge commit is not on this branch. | `f71fdfc` is `origin/main`-only; branch diverged. | Branch divergence | Do not re-verify or reopen P2 on this branch. Treat P2 as merged on main; branch will receive it on a later merge, which R0 does not authorize. |
| C-10 | Runtime correctness and security findings are described as "defects" without a clean-tree reproduction. | Modified runtime files; dirty worktree. | Evidence limitation | Classified as **acceptance requirements**, not accepted defects. R2 must reproduce each on a defined commit before fixing. |

---

## 4. Reconciled status of the strategy surface

These statements are the R0 baseline. They replace conflicting claims for planning purposes.

1. **One package owns strategy logic.** `corex-strategy-engine` contains `Strategy`, `ContextBuilder`, `IndicatorManager`/`Registry`, `ParamSchema`, `StrategyDataManager`, `StrategyStateStore`, `Position`, `PlotBuffer`, validator/manifest modules and the template.
2. **Four descriptions exist today:** runtime implementation, hand-written manifest, validator rules, and loader/compiler expectations. They do not agree. This is the root problem, not missing features.
3. **Lifecycle is nominally five hooks** (`onStart`, `onBar`, `onTick`, `onFill`, `onStop`). `onFill` is shadowed on the instance but is not dispatched by the inspected host path. `next` is phantom. `onMarketData` is dispatch, not an author hook. `generateSignal` is an alias family, not a sixth hook.
4. **Warmup does not pre-roll indicators.** It ingests bars into the data manager only. The failure path can throw `ReferenceError` on a boot-scoped identifier. `onStart` can therefore precede a usable indicator state.
5. **Shutdown is incomplete.** `engine.stop()` does not stop active runtimes; `restart()` is `stop(); start();`; timers, listeners and subscriptions are not proven drained; state flush is fire-and-forget.
6. **Dispatch can double-advance indicators** for tick-only strategies on bar packets and uses an uncancellable 2-second `Promise.race` around `broker.handle`.
7. **Security is not proven.** The worker path validates in the parent and constructs in the worker, bypassing scanner/safe-instance checks in the worker. A second active-strategy registry exists. SEC-01/SEC-03 remain open.
8. **Performance claims are unsupported.** No end-to-end tick→hook→signal→broker benchmark artifact exists; the worker-pool cost artifact is missing. Per-packet allocation and double indicator advance are code-level concerns, not measured regressions.
9. **Frontend does not consume the manifest.** Monaco is wired for JS editing and server diagnostics, but has no CoreX-aware completion/hover. The legacy `front_end` teaches invented endpoints. `front_end_next` is untracked.
10. **Persistence is adequate but not a contract.** `strategies` stores source/schema/runtime params/state/cache; `strategy_runtimes` stores identity and params; `strategy_versions` is unused. Settings scopes and provenance are not consistently modeled.

Full evidence and per-section findings: `plans/reports/STRATEGY_API_STANDARDIZATION_RESEARCH.md`.

---

## 5. Constraints carried into R1

The following are binding and were stated by Owen:

- No broad legacy deletion. P4/P5 remain gated; branch deletions are quarantined until a merge-approved PR proves stored-strategy compilation.
- No new strategy methods until the existing surface is classified as canonical, deprecated, internal or removed.
- Runtime correctness and security findings are acceptance requirements, not backlog suggestions.
- Both research reports and their evidence are preserved. R0 did not edit the Qoder report.
- Server authority, runtime identity, broker modes, 5,000-candle cap, risk ownership and the 5-hook lifecycle remain unchanged.
- No migration, database write, source change, merge, rebase, reset or cleanup was performed in R0.

---

## 6. Corrections applied in R0

| Record | Correction |
|---|---|
| `plans/tasks/STRATEGIES-WORKSPACE-CLOSEOUT.md` | Added a dated correction: editor is Monaco, not CodeMirror 6; `front_end_next/` is untracked in this worktree. Body preserved. |
| `packages/corex-strategy-engine/AGENTS.md` | Marked the worker-pool cost citation as missing/unverified and the "functional" claim as unverified pending dual-registry resolution. |
| `plans/ROADMAP.md` | Added R0/R1 design-gate section with baseline facts and a no-status-change statement. P3/P4/P5 rows unchanged. |
| `plans/decisions.md` | Recorded Owen's R0/R1 approval, constraints and deliverable paths. |

No source file, test, migration or database row was changed.

---

## 7. Open verification items handed to R1/R2

| ID | Item | Why it matters | Owner phase |
|---|---|---|---|
| V-01 | Reproduce every runtime defect on a named commit with the dirty tree excluded or recorded. | Prevent fixing worktree-only code. | R2 |
| V-02 | Confirm `onFill` dispatch in the live host path and define the payload contract. | Lifecycle correctness. | R2 |
| V-03 | Prove indicator readiness after warmup for EMA/ATR at `lookback`. | Silent strategy misbehavior. | R2 |
| V-04 | Prove zero timers/listeners/subscriptions after stop and restart. | Leaks and ghost runtimes. | R2 |
| V-05 | Resolve worker dual registry and parent/worker validation bypass, or formally disable the path. | SEC-03. | R2 |
| V-06 | Obtain read-only compile-all evidence for stored strategies before any P4/P5 merge. | Prevent breaking user strategies. | R7 |
| V-07 | Commit `front_end_next/` or declare it out of scope so frontend evidence has a version. | Contract consumption cannot target untracked code. | R5 |
| V-08 | Restore or retire the worker-pool cost analysis artifact. | Performance claims. | R6 |
| V-09 | Commit the OpenCode report or record its canonical location. | Evidence preservation. | R1 |
| V-10 | Decide whether the 2-second broker dispatch timeout is a contract or a bug; define cancellation semantics. | Runtime safety. | R2 |

---

## 8. R0 exit criteria

| Criterion | Status |
|---|---|
| Baseline SHAs, branch divergence and dirty-tree scope recorded | MET |
| Legacy presence reconciled per ref | MET |
| All conflicting records classified with a resolution | MET (C-01–C-10) |
| No destructive or irreversible action taken | MET |
| Constraints and non-authorizations explicit | MET |
| Target architecture input list handed to R1 | MET |
| Stored-strategy compile evidence | NOT MET — external dependency (V-06) |
| Clean-commit reproduction of runtime defects | NOT MET — scheduled R2 (V-01) |

**R0 is complete as a reconciliation record.** It does not authorize implementation. R1 is the next deliverable.
