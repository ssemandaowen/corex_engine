# R7 — Compatibility and Legacy Retirement

**Status:** CLASSIFICATION COMPLETE — DELETIONS BLOCKED BY SEPARATE P4/P5 APPROVAL

## Classified surfaces
- Canonical contract: `packages/corex-strategy-engine/src/contract/registry.js` + generated JSON. KEEP.
- Canonical parameter implementation: `packages/corex-strategy-engine/src/params/*`. KEEP.
- Compatibility facades: `ParamSchema.js`, `ParamResolver.js`, `StrategyParamUtils.js`. KEEP temporarily; repository tests pin delegation identity.
- Legacy `@utils/strategy/*` and `@utils/BaseStrategy`: absent in this checkout; residual comments/tests/roadmap references require P4/P5 record reconciliation, not blind deletion.
- Legacy manifest: superseded and not used as a generation checklist. No production import was found.
- `front_end/src/api/strategies.ts#getManifest`: broken stale route declaration. Classified for frontend backlog `STRAT-002`, not modified by this authoritative-backend pass.

## Dependency evidence
- Live/backtest resolution imports `resolveParams` from `corex-strategy-engine`.
- Runtime patch uses `ParamSchema.applyPatch` in `engine/services/runtimeService.js`.
- Manifest route and sync script use package exports.
- Package compatibility tests prove façade delegation and no duplicate updateParams mixin.

## Retirement boundary
- Do not delete compatibility facades solely for file-count reduction; migrate first and pin behavior with tests.
- Do not rename/delete the legacy Strategy references in comments or unrelated tests until P4/P5 scope and stored-strategy compile proof are satisfied.
- No database migration or legacy DB strategy cleanup performed in this programme.
