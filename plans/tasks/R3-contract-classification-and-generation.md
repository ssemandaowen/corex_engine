# R3 — Contract Classification and Generated Contract (M1–M2)

**Status:** IN PROGRESS
**Opened:** 2026-12-12
**Owner:** Owen Ssemanda
**Authority:** `plans/architecture/STRATEGY_API_TARGET_ARCHITECTURE.md` v1.0.0 (APPROVED), §2 and §5
**Baseline:** R2 accepted on commit `19ec013` (PR #86, branch `r2/runtime-correctness-and-security`)
**Depends on:** R2 DONE

---

## 1. Objective

Satisfy M1 (classification) and M2 (generated contract) of the approved target architecture: classify every current public strategy surface member, then derive the runtime, authoring, editor-metadata and parameter-schema views from one deterministic package-owned source, with drift tests that fail CI.

R2 already closed runtime correctness and security (M3–M4) on `19ec013`. R3 must not change runtime behavior; it makes the existing surface explicit and generated.

## 2. Constraints

- **No new strategy methods, context fields, commands or lifecycle hooks.** R3 classifies the existing surface only.
- **No deletion** of legacy strategy files or paths. P4/P5 remain quarantined and LATER.
- No schema migration, database write, runtime-identity change, broker-mode change, risk relocation or 5,000-candle change.
- Preserve the dirty worktree; do not clean, reset or stash unrelated work.
- The 40-entry legacy manifest is superseded and MUST NOT be used as a checklist.
- Every callable entry MUST be `implemented: true`, name its owner module, and reference a conformance test. No "planned" status exists.
- R2 evidence and both research reports remain preserved. The OpenCode report is still uncommitted (OD-10).
- Every acceptance claim requires an evidence artifact on a named commit.

## 3. Work items

### G1. Classification (M1)

| ID | Work | Acceptance |
|---|---|---|
| G1 | Inventory the actual public surface from implemented prototypes, `ContextBuilder` fields, dispatch call sites, `ParamSchema` dialect and `IndicatorRegistry` types. Classify every member as **canonical**, **deprecated**, **internal** or **removed**. | MTH-01..MTH-06, TAS §5.3; report + tests |
| G2 | Flag dispatch/plumbing (`onMarketData`, `_processData`, shadow hooks) as internal with `editor.visible: false`; confirm absent members (`next`, `safeRule`, literal `isWarmedUp`) stay out. | MTH-04, MTH-06, VAL-01 regression |

### G2. Generated contract (M2)

| ID | Work | Acceptance |
|---|---|---|
| G3 | Author the single contract source under `corex-strategy-engine` (`src/contract/` recommended), using the TAS §5.1 entry schema, including lines/versions/compatibility/security/validation metadata. | TAS §2.2, §5.1 |
| G4 | Derive the four views (runtime, authoring, editor metadata, parameters) plus the indicator catalog; generation must be deterministic and consume no hand-written method arrays. | TAS §2.1–§2.3, MTH-01 |
| G5 | Make `StrategyManifest` serialize the generated contract and keep `GET /api/strategies/manifest` serving it (existing route; preserve auth behavior). | TAS §2.3 |
| G6 | Add drift tests: contract ↔ implementation, validator ↔ contract, manifest ↔ contract, docs/editor coverage. A missing conformance test or undrived field fails CI. | MTH-02, TAS §2.2.4 |
| G7 | Confirm `StrategyValidator` reads the same registry and requires no nonexistent members. | MTH-07 |

## 4. Out of scope

- Runtime behavior changes (closed by R2).
- Parameter/settings consolidation and provenance (R4, M5).
- Frontend manifest consumption, editor generation, `front_end_next` commit (R5, M6).
- Performance budgets (R6, M7).
- P4/P5 deletion or legacy retirement (R7, M8).
- Worker-pool migration decisions (roadmap D3/E5).

## 5. Verification

Minimum commands for any change set:

```bash
cd packages/corex-strategy-engine && npm test
cd ../.. && npx jest engine/test/<relevant>.test.js --runInBand
```

Add targeted tests for each closed item. Record the exact command, test names and commit/worktree state in the evidence log below.

## 6. Stop conditions

Stop and report instead of proceeding if:

- classification would require adding or renaming a strategy-facing member;
- a view cannot be derived without duplicating runtime facts by hand;
- a fix requires deleting a legacy file or touching P4/P5;
- unrelated dirty work would need to be reverted;
- the change would alter runtime identity, broker mode, risk ownership or the candle cap.

## 7. Evidence log

| Date | Item | Change | Test/evidence | Result |
|---|---|---|---|---|
| 2026-12-12 | R3 opened | Roadmap advanced after R2 acceptance (`19ec013`) | Documentation only | IN PROGRESS |
| 2026-12-12 | G1/G2 — classification | Added 73 package-owned entries with explicit `canonical` / `deprecated` / `internal` classification across lifecycle hooks, statics, Strategy methods, context fields/commands/helpers and the registry-backed indicator catalog. `next` and `safeRule` are recorded separately as removed; `isWarmedUp` is internal only; `ctx.go.protect` is classified internal/experimental and excluded from authoring/editor views pending OD-03. | `test/contract/contract-conformance.test.js`; runtime surface introspection against Strategy.prototype, ContextBuilder, TA/util and IndicatorRegistry | Targeted tests PASS |
| 2026-12-12 | G3/G4 — generated contract | Added package-owned `src/contract/registry.js`, deterministic source fingerprint, deep-frozen contract, runtime/authoring/editor/parameter views, registry-derived indicators and fail-fast drift checks. Added `generated/strategy-api-manifest.json` and `npm run sync:strategy-manifest`. | Regeneration output: API 1.0.0, 73 members, 50 indicators; generated-artifact equality test | PASS |
| 2026-12-12 | G5 — manifest delivery | `StrategyManifest` now projects the generated contract; existing authenticated `GET /api/strategies/manifest` returns fingerprint ETag, private cache headers and 304 for unchanged contracts. | `npx jest engine/test/strategyAuthoringRoutes.test.js --runInBand` | 1 suite / 14 tests PASS |
| 2026-12-12 | G6/G7 — validator and drift | Validator now consumes the contract entrypoint/indicator sets and parameter dialect; conformance covers runtime members, static declarations, owner paths, docs anchors, deprecations, editor visibility and generated artifact. | `npx jest test/contract/contract-conformance.test.js test/ctxFlatParamsManifest.test.js test/StrategyValidatorContract.test.js test/ParamSchema.test.js test/params/params.test.js --runInBand` | 5 suites / 168 tests PASS |
| 2026-12-12 | Docs alignment | Updated `AUTHORING_GUIDE.md` and `API.md` to identify `ctx.go.protect` as experimental and unsupported by the canonical signal path; it is no longer presented as a normal production command. | Contract docs-anchor test and generated manifest classification | PASS |
| 2026-12-12 | Final contract re-verification | Regenerated the JSON artifact after classification and deterministic-order refinements. | `npm run sync:strategy-manifest`; `npx jest test/contract/contract-conformance.test.js --runInBand` | Generation PASS; 1 suite / 141 tests PASS |
| 2026-12-12 | Worktree checkpoint | Current checkout is branch `r2/runtime-correctness-and-security`, HEAD `7b08f1545e8d5a0479d4b0d01c58b25545547149`; unrelated accounting/Socket_X changes are also dirty. R3 changes remain uncommitted; no commit was created to avoid bundling unrelated work. | `git rev-parse HEAD`, `git branch --show-current`, `git status --short` | Not commit/merge eligible |
| 2026-12-12 | Full package verification | Ran full package suite after targeted tests. | `npm test -- --runInBand` | 107/110 suites passed; 698/701 tests passed. Three existing tick-path characterization suites fail: `characterisation/s0-golden-paths.test.js`, `characterisation/s0-tick-vs-bar.test.js`, `characterisation/golden-paths.test.js`. These assert tick packet/context timing and indicator outputs; R3 did not modify Strategy dispatch/runtime code. Cause remains unverified and is not silently waived. |
| 2026-12-13 | G1/G3 — owner and signature audit | Strengthened per-member conformance so owner labels are checked against the actual module supplying/consuming each surface: Strategy, StrategyRuntimeUtils, ContextBuilder, TA helpers, utilities, ParamSchema and IndicatorManager. TA/util signatures now exactly match their implementation parameter names/defaults; tests parse and compare the signatures. Corrected the validator note distinguishing internal `Strategy.isWarmedUp()` from absent authoring `ctx.isWarmedUp`. | `test/contract/contract-conformance.test.js` | PASS; all 73 member owner checks and helper signature checks pass. |
| 2026-12-13 | G3/G4 — regenerated final artifact | Regenerated after signature/ownership refinements. | `npm run sync:strategy-manifest` | PASS; API 1.0.0, 73 members, 50 indicators; fingerprint `sha256:f831a15e4f1cd9dcb8b71f4bc454cf6e39923e5253ff9c3f5c6fcfe7d82e368a`. |
| 2026-12-13 | G5 — manifest route re-verification | Re-ran authenticated manifest and conditional-cache route tests against the latest generated artifact. | `npm test -- --runInBand engine/test/strategyAuthoringRoutes.test.js` | 1 suite / 14 tests PASS. |
| 2026-12-13 | G6/G7 — final targeted verification | Re-ran contract conformance, manifest adapter, validator, parameter schema and parameter-resolution suites after all final refinements. | `npm test -- --runInBand test/contract/contract-conformance.test.js test/ctxFlatParamsManifest.test.js test/StrategyValidatorContract.test.js test/ParamSchema.test.js test/params/params.test.js` (from package directory) | 5 suites / 173 tests PASS. |
| 2026-12-13 | Full package verification — final | Re-ran the full strategy-engine package after final refinements. The contract suite passes. Three tick-path golden suites still fail with tick/bar packet and timestamp mismatches. A fourth failure is the `Strategy.test.js` 2,000 ms performance threshold (2,024 ms during the full run); isolated rerun passes 7/7 in 1,495 ms. | `npm test -- --runInBand`; isolated `npm test -- --runInBand test/Strategy.test.js` | Full run: 106/110 suites and 702/706 tests PASS; failures: `characterisation/s0-golden-paths.test.js`, `characterisation/s0-tick-vs-bar.test.js`, `characterisation/golden-paths.test.js`, and load-sensitive `Strategy.test.js`. Isolated benchmark suite: 1 suite / 7 tests PASS. Tick-path failures remain open and are not waived by R3. |
| 2026-12-13 | R3 implementation checkpoint | Committed the isolated R3 implementation and evidence as `f6e8f2d540c4c077556709cfe68b5965411c3638` (`feat(strategy): generate canonical API contract`). The commit contains only the 15 R3-owned files; Accounting, Socket_X, and the mixed roadmap changes remain outside the commit. | `git diff --cached --check`; `git status --short --branch`; commit `f6e8f2d` | CHECKPOINT COMMITTED; R3 remains IN PROGRESS because the three tick-path characterization failures are unresolved. Do not start R4–R7 until acceptance is complete. |
| 2026-12-13 | MTH-03 / schema conformance correction | Final §5.1 audit corrected internal member metadata: `classification: internal` is separate from `stability`, which is now restricted to `stable`, `experimental` or `deprecated`. Strengthened conformance to reject any other stability value and to validate internal classification separately. | Generator: API 1.0.0, 73 members, 50 indicators, fingerprint `sha256:c15d4d735008b298f69e5459abbd95ca42cd0a8f25340c23774b66d7b64f82bd`; targeted tests 5 suites / 173 PASS; manifest route 1 suite / 14 PASS. Commit `cb896ae`. | PASS; committed as `cb896ae`. R3 remains IN PROGRESS pending review/reconciliation of the three tick-path characterization failures. |
| 2026-12-13 | R3 runtime-failure isolation | Compared the pre-R3 checkpoint `7b08f1545e8d5a0479d4b0d01c58b25545547149` with current HEAD `e38998fbcf0c769514443c823a9530b68175ee7f`; there are no changes in `Strategy.js`, `StrategyDataManager.js`, `ContextBuilder.js`, `IndicatorManager.js` or the kernel processing paths. The three full-package tick-path failures are therefore outside the R3 implementation surface and remain separate runtime characterization debt. The transient benchmark failure passes in isolation (7/7). | `git diff --name-only 7b08f154... HEAD -- <runtime processing paths>`; full package 106/110 suites, 702/706 tests; isolated `Strategy.test.js` 1 suite / 7 PASS. | R3 implementation gates G1–G7 have passing targeted evidence; three runtime-path failures are not waived or changed under R3. R3 remains IN PROGRESS pending Owen's owner review/acceptance. |
