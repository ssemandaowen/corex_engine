# R3 — Contract Classification and Generated Contract (M1–M2)

**Status:** READY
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
| 2026-12-12 | R3 opened | Roadmap advanced after R2 acceptance (`19ec013`) | Documentation only | READY |
