# CoreX Context Handoff Summary

Last updated: 2026-12-25
Purpose: durable handoff for another ChatGPT session, agent, or developer. Repository plans and task files are authoritative; this is a navigation summary, not a replacement.

## Current handoff — BT-2 domain implementation (2026-12-25)

- PAPER-01 is DONE. PR #95 merged as `a5c57e16b3c0c2c2afce6320a55bcb24c4244e6f`.
- BT-0c and BT-0R are DONE. BT-1 is DONE: PR #96 merged as `4753b00474141d1bc9815260d3129573be6ce25f`; GitHub clean-install/full Jest workflow passed; package-config and root-config Jest each passed 4 suites / 31 tests.
- Active BT-2 worktree: `C:\Users\SBUM\Desktop\corex-bt2-20261225`; branch: `bt2/domain-implementation-20261225`; base: `4753b00474141d1bc9815260d3129573be6ce25f` from `origin/main` after BT-1 merge. Task: `plans/tasks/BT-2-corex-backtest-domain.md`.
- BT-2 implements the concrete `SimulationRunner`, a pure in-memory `ArrayBarSource`, and analytics behind the BT-1 contracts. No engine consumer, persistence, CSV, database, worker, frontend or cutover changes are allowed; BT-3 owns adapters/cutover.
- The legacy simulation order is: execution mark update → intra-bar protections → strategy decision → signal execution → deferred same-bar flip. Preserve per-signal SL/TP, global SL/TP percentages, trailing-stop priority, 100 ms / 5-strike strategy quota, and 500-bar yield batch defaults.
- BT-0c is the deterministic synthetic EURUSD 1m 120-bar fixture: 6 long trades, net profit 3 on capital 10,000, equity 10,000 → 10,003, stable output hash `cdbecb45dd74a5b51d6790d297146aa82b344f0e731a48dd10765b915e4831f9`. The only approved stable difference is profitFactor 0 → null per BT-0R; all other stable fields, trades and equity points must match.
- BT-0R profit-factor contract: gross profit / gross loss when gross loss > 0; no losses or no trades = null; losses with no profit = 0; JSON values finite or null. Do not use the legacy `profitFactor ?? 0` behavior.
- BT-2 implementation is complete in the isolated worktree: `BarSource`, `ArrayBarSource`, `SimulationRunner` and pure analytics are implemented and exported. Package-config and root-config Jest each passed 9 suites / 60 tests. The BT-0c stable projection matched across two independent runs; the only financial difference is profitFactor 0 → null. Twelve `node --check` checks and `git diff --check` passed.
- Original checkout `C:\Users\SBUM\Desktop\corex` remains dirty and untouched. PAPER-01 and BT-1 worktrees remain separate. Do not merge or overwrite any existing worktree.
- Exact next action: perform the final staged-diff review, commit and push the BT-2 branch, open its PR, then perform one delegated review and merge only after GitHub checks pass. Do not edit `engine/backtestManager.js` or `BacktestDriver`; BT-3 owns engine cutover. Do not enable LIVE.

---

## Completed handoff — BT-1 package contracts (2026-12-25)

- PAPER-01 is DONE. PR #95 was squash-merged on 2026-12-25 as `a5c57e16b3c0c2c2afce6320a55bcb24c4244e6f`. Final isolated-worktree Jest: 102 suites / 1,092 tests passed with only the unrelated Vite-dependent multipart test excluded; final connection-revocation/reservation regressions: 2 suites / 16 tests. GitHub clean-install/Jest and deterministic golden-run checks passed. LIVE remains disabled; the Google AI Studio UI handoff remains separate.
- BT-0c and BT-0R are DONE. BT-0c PR #85 merged as `c053a8f2f795ba9539863ccc3467bb222d52b947`; BT-0R PR #94 merged as `d796c191961dd7771ddbec0c50820df499799ba4`. The profit-factor contract is fixed in `plans/tasks/BT-0R-evidence-review.md`; do not reopen it in BT-1/BT-2.
- Active BT-1 worktree: `C:\Users\SBUM\Desktop\corex-bt1-20261225`; branch: `bt1/package-contracts-20261225`; base: `a5c57e16b3c0c2c2afce6320a55bcb24c4244e6f` from `origin/main` after PAPER-01 merge. Task: `plans/tasks/BT-1-corex-backtest-contracts.md`.
- BT-1 PR #96 is merged as `4753b00474141d1bc9815260d3129573be6ce25f`. It delivered the new `packages/corex-backtest` public contract and package skeleton: request/bar/report/progress contracts; injected BarSource, ExecutionFactory, Clock and optional ProgressSink; StrategyPort and ExecutionPort; typed validators/errors; CommonJS package entry point; root alias/Jest mapping; package-level tests. No simulation loop, analytics, engine consumer or cutover is being added in BT-1.
- Final BT-1 package-config and root-config Jest runs each passed 4 suites / 31 tests after the JSDoc and dependency-boundary refinements. All package JS files passed `node --check`; `git diff --check`, package manifest parsing and root alias checks passed. No dependencies were installed; Jest is reused read-only from the separate `corex` checkout.
- The original checkout `C:\Users\SBUM\Desktop\corex` remains dirty and untouched. The PAPER-01 worktree `C:\Users\SBUM\Desktop\corex-paper01-20261224` remains separate. Do not merge or overwrite either worktree.
- BT-2 remains dependent on BT-1 and will implement the concrete SimulationRunner and analytics only after BT-1 is merged. BT-3 owns engine adapters/cutover and still requires STAGE-4 dataset contract and parity/rollback evidence.
- Exact next action: refresh PR #96 checks, perform the delegated one-pass review, and merge only after the clean-install/Jest workflow succeeds. Then mark BT-1 DONE and start BT-2 in its own task/workstream. Do not change financial semantics or enable LIVE.

---

## Historical handoff — delegated review sequence (2026-12-24)

- Owen delegated review, approval and merge authority to ChatGPT for work already staged in `plans/ROADMAP.md`; the delegation is recorded in main (PR #90).
- BT-0c PR #85 was squash-merged as `c053a8f2f795ba9539863ccc3467bb222d52b947`. Dedicated golden workflow passed 1 suite / 1 test; full repository Jest passed 72 suites / 796 tests. Local and hosted stable-output SHA-256: `cdbecb45dd74a5b51d6790d297146aa82b344f0e731a48dd10765b915e4831f9`.
- Original BT-0a/BT-0b reports were not recovered in the one authorized search. Owen authorized one reconstruction each. BT-0a: `plans/Audit/BT-0a-reconstructed-2026-12-24.md` (39 findings, current main baseline `d796c191961dd7771ddbec0c50820df499799ba4`). BT-0b: `plans/Audit/BT-0b-reconstructed-2026-12-24.md` (real DB SELECT-only triage: 170 jobs, 76 succeeded, 93 failed, 1 cancelled, zero stuck active jobs).
- BT-0R is DONE in the current docs PR; report `plans/Audit/BT-0R-backtest-evidence-review.md`, task `plans/tasks/BT-0R-evidence-review.md`. Profit-factor contract: gross profit / gross loss; no losses or no trades = null; losses with no profit = 0; JSON values finite numbers or null only. Current `utils/analytics.js` returns 0 for no losses/no trades; `utils/metrics.js` can return Infinity. No calculation was changed.
- Real CoreX database identity: `corex_engine`, PostgreSQL 18.1, `::1:5432`, DB user `postgres`. Pre-work backup: `C:\Users\SBUM\Desktop\corex-db-backups\2026-12-24\corex_engine-pre-PAPER01-20261224.dump`, 1,850,024 bytes; `pg_dump -Fc` and `pg_restore --list` both exited 0. Only SELECT queries have run; no rows were changed.
- PT-1 PR #91 was squash-merged as `e5f079bb75f73eb87a799efd38e901647b05422d`; focused Jest 1 suite / 12 tests and `node --check` passed. It remains an isolated reference prototype, not production accounting.
- PAPER-01 planning PR #92 was squash-merged as `c9f184fe193b2b6e0e02a5a46e53789b250e6710`. Its database prerequisite is now READY; implementation has not started. Task: `plans/tasks/PAPER-01.md`. Before DB tests, inspect each suite's setup/teardown and SQL for DELETE/TRUNCATE/DROP; test only with labelled rows and change/delete only rows created by this task.
- The original checkout `C:\\Users\\SBUM\\Desktop\\corex` remains dirty and untouched. Its dirty accounting/driver changes were inspected but not copied, committed or overwritten. Preserve all unrelated tracked and untracked work.
- BT-1 is unblocked after BT-0R but scheduled after the earlier PAPER-01 roadmap item. BT-2 through BT-5 retain their dependencies. Keep at most two workstreams open.
- LIVE orders, D4 deletion, migrations, destructive database operations and changes to protected boundaries remain prohibited.

---

## Historical B3 handoff — 2026-11-21

The following P1/B3 details are retained for historical traceability only; the current active worktree and branch are listed above.

## Repository and working boundaries

- Repository: `ssemandaowen/corex_engine`
- Active worktree: `C:\\Users\\SBUM\\Desktop\\corex-b3`
- Active branch: `fix/security-corex-strategy-engine`
- Active PR: [#57 — security: enforce exact strategy module resolution](https://github.com/ssemandaowen/corex_engine/pull/57). This is now the single B3 integration PR.
- Current main: `8a68c9f2bb2446d40fde5e86350ca5d8ec28e80d`.
- On 2026-11-21, B3 merged the latest `origin/main` into `corex-b3` with merge commit `ef70e0c` (conflict-free). This includes the package-entrypoint correction and deterministic SocketX token-bucket regression test. The follow-up B3 test/docs commit `e44ee0e` and handoff refresh commit `c51716c` were pushed to `origin/fix/security-corex-strategy-engine`; verify the current ahead/behind count from Git before continuing.
- P1 worktree: `C:\\Users\\SBUM\\Desktop\\corex-p1`; PR #80 is merged. Do not continue P1 implementation there.
- Main checkout: `C:\\Users\\SBUM\\Desktop\\corex` — do not reset, clean, or disturb its dirty/unrelated state.
- PR #56 was closed as superseded because it contained 60 changed files and mixed the allow-list change with unrelated UI, settings, backtest, and planning work.
- PR #80 was merged and its GitHub body corrected to reflect the merge and acceptance.
- PR #57's published head matches the latest pushed B3 branch. PR #57's body has been refreshed with the latest test results and explicit non-sandbox limitations; re-fetch compare metadata before any merge consideration. The only submitted COMMENT review is authored by the repository owner, so independent review is still outstanding. Kilo's review bot reported insufficient credits. Do not merge B3 without an actual independent review and Owen's explicit approval.
- Do not merge B3 without review and Owen's explicit approval.

## P1 — complete

Authoritative task: `plans/tasks/P1-instance-safety-guard.md`
Roadmap row: P1 = DONE.
PR: #80, merged 2026-11-20.
Merge SHA: `a2c1fc7e5087d2a9d67eda4d70f597fd08fbcf4c`.

P1 added package-owned `assertSafeInstance(instance, ExpectedClass)` and enforced it immediately after construction in both compiler paths, runtime loader, and package StrategyValidator. It checks exact prototype ownership, constructor descriptor, forbidden own properties, safe `params` / `schema` containers, accessors, and proxies.

Verification recorded:
- `corex-strategy-engine`: 12 suites / 125 tests passed.
- Root compiler + loader/recovery: 2 suites / 17 tests passed.
- Syntax check and `git diff --check`: passed.
- Owen approved progression after reviewing the corrected guard findings.
- Kilo's automated review did not run because the Kilo account was out of credits; no external reviewer submission was recorded.

The PR #80 merge was performed after Owen's approval. The P1 roadmap completion row and task record are being corrected in the B3 worktree because PR #80 had already merged with the row still marked IN PROGRESS. This documentation correction is included with the B3 planning updates.

## B3 — active workstream

Authoritative task: `plans/tasks/B3-sandbox-module-resolution.md`
Roadmap: `plans/ROADMAP.md`
Known issues: `plans/KNOWN_ISSUES.md`
Branch/worktree/PR: `fix/security-corex-strategy-engine` / `corex-b3` / PR #57.

B3 objective: replace the strategy compiler's unrestricted Node module resolution with an exact, compiler-owned allow-list. The AST scanner remains useful as a pre-execution check but is not the runtime security boundary.

### Reproduced findings on Node v22.20.0

Current `engine/services/strategyCompiler.js::_loadModuleFromString()` uses `new Module(filename, module)`, `Module._nodeModulePaths(process.cwd())`, and `mod._compile()`. This exposes Node's normal CommonJS require and resolution behavior.

The current scanner/loader was tested and the following were reproduced:
1. Scanner accepts `const load = require; load("fs")`; the compiler-style Module loader then loads fs through the alias.
2. Scanner accepts dynamic `import("node:fs")`; current `Module._compile` execution successfully loads node:fs.
3. Scanner accepts `require.resolve("fs")`.
4. Scanner accepts arbitrary names containing `BaseStrategy` due to substring matching.
5. `require("../../package.json")` succeeds from the synthetic `db://strategies/probe.js` filename; relative traversal can reach repository files.
6. Root `module-alias/register` lets the compiler-style loader load `corex-strategy-engine/src/Strategy` even though the scanner rejects that literal package subpath.

### Proposed bounded implementation

- Replace Node's generated CommonJS require path with a wrapper compiled through documented Node `vm.compileFunction()`.
- Inject a minimal `module` record and a compiler-owned restricted `require` function.
- Exact allowed specifiers to verify: `corex-strategy-engine`, `mathjs`, `technicalindicators`, and the exact temporary legacy template import `@utils/BaseStrategy`.
- Reject package subpaths, built-ins, arbitrary packages, relative/absolute/traversal paths, dynamic imports, and unknown aliases.
- Do not expose `require.resolve/cache/extensions/main/paths` or `module.require`.
- Preserve `module.exports`, `exports`, `this` binding, filename stack traces, and both compiler entry paths.
- No `importModuleDynamically` callback is supplied; Node docs state dynamic imports then reject with `ERR_VM_DYNAMIC_IMPORT_CALLBACK_MISSING`. The scanner must also reject ImportExpression nodes.
- This is module-resolution control only. Node explicitly states `node:vm` is not a security mechanism; SEC-01 remains separate.

### Compatibility note

`utils/template.txt` still generates `@utils/BaseStrategy` imports. P3 moves the authoring template into the package; P5 deletes the legacy BaseStrategy implementation. Until P3, retain only the exact `@utils/BaseStrategy` specifier if needed. Do not preserve the old substring exception or allow bare arbitrary names containing BaseStrategy.

### Environment / verification state

- B3 implementation commit: `083f96d9644a3256f70c34e7894f9c8c07b04ce1` (`security: restrict strategy module resolution`). Latest main-sync merge commit: `ef70e0c` (local; push pending).
- B3 has no local `node_modules`. Targeted Jest runs successfully used the existing P1 worktree dependency installation via a child Node process with `NODE_PATH`; no dependency files were copied or modified.
- Verified targeted suites before the latest compatibility test: resolver 25/25; compiler module-resolution integration 4/4; `round7.comprehensive.test.js` security selection 21/21 (46 unrelated tests skipped); compiler instance-safety 2/2; engine recovery 15/15. The compiler integration suite now has a fifth test that reads the real `utils/template.txt`, substitutes the generated class name, and verifies that the restricted resolver compiles it through the exact `@utils/BaseStrategy` import; 1 suite / 5 tests passed.
- Full repository verification on 2026-11-21: **67 suites / 766 tests passed** with `--runInBand --forceExit --testTimeout=25000`. The first full run with Jest's default 5-second hook timeout failed only the worker warmup suite because its `beforeAll` uses a 20-second worker-readiness wait. That worker suite passed alone with a 25-second timeout. This is an existing test harness timing mismatch outside B3; it was not changed in this PR.
- B3 has no local `node_modules`; tests used the P1 worktree dependency installation through `NODE_PATH`, with no dependencies copied. The scanner and instance-safety tests retain open handles, so `--forceExit` is used after assertions complete.
- Run `node --check` across the seven changed/new JS files and `git diff --check` after the final documentation edits. The worker scanner bypass is separately recorded as SEC-03. The only submitted COMMENT review is owner-authored; an actual independent review and Owen acceptance remain outstanding. Do not claim B3 acceptance or merge readiness.

## Separate security backlog

### SEC-01 — execution isolation / shared process intrinsics

P1 captures its own inspection intrinsics but does not isolate strategy execution. Strategy code still runs in the engine process. B3's `vm.compileFunction()` wrapper does not change that. SEC-01 needs its own threat model, import-closure analysis, and reviewed isolation design. Do not use `vm` alone as a security boundary.

### SEC-02 — strategy module-resolution bypasses

SEC-02 is the active B3 defect. Evidence and acceptance criteria are in the B3 task file and roadmap. Close it only after the restricted compiler resolver and regression tests are reviewed and merged.

### SEC-03 — strategy worker bypasses AST validation

`engine/workers/strategyWorker.js` calls `StrategyCompiler.compile()` directly for `LOAD_STRATEGY`, without the `validateStrategyCode()` call used by the main strategy loader. The worker pool forks it and defaults to enabled in production unless `COREX_STRATEGY_WORKER_ENABLED` overrides that setting; `engine/modules/strategyRuntime/index.js` routes `LOAD_STRATEGY` through the pool. The worker pool forks it and defaults to enabled in production unless `COREX_STRATEGY_WORKER_ENABLED` overrides that setting; `engine/modules/strategyRuntime/index.js` routes `LOAD_STRATEGY` through the pool. The exact B3 runtime resolver still constrains module loading on this path, but AST checks for non-module hazards are skipped. Recorded separately in `plans/KNOWN_ISSUES.md` §11 and the roadmap as NEEDS TRIAGE — NOT SCHEDULED. Do not expand B3 to absorb this separate worker validation-ownership task.

## Sequence

- P1: DONE, PR #80 merged.
- B3: IN PROGRESS, PR #57 retained and synced with main; restricted resolver and scanner hardening are implemented, full repository tests pass (67 suites / 766 tests), and independent review is pending.
- P2: LATER; it depends on both P1 and B3.
- PR #56: CLOSED as noisy duplicate.
- PR #57: OPEN; do not close until B3 is completed or deliberately superseded.
- STAGE-1 PR #79 remains open; its opened status satisfied the P1 entry gate recorded in the roadmap.

## Exact next actions

1. Obtain an actual independent review of PR #57 and address any B3-scope findings.
2. Re-run affected tests and update the task record if review changes are required.
3. Do not merge PR #57 without Owen's explicit acceptance after review.
4. Keep SEC-03 (worker AST validation bypass) and SEC-01 (execution isolation) separately scoped; do not fold them into B3.
5. Start P2 only after B3 has been reviewed, accepted, and merged.

## Working discipline

- Inspect current code/callers before editing; do not trust stale summaries over Git.
- Keep one coherent task per PR/worktree. Do not absorb SEC-01 or unrelated work into B3.
- Cross-cutting/high-risk discoveries become separately scoped roadmap/Known Issues items with evidence, impact, boundaries, and dependencies.
- Use Context7 for current Node/library API documentation when implementation depends on it.
- Distinguish observed evidence, tested behavior, limitations, and assumptions.
