# R4 — Parameter/Settings Consolidation and Provenance

**Status:** IMPLEMENTATION IN PROGRESS — R3 owner acceptance gate remains unresolved
**Opened:** 2026-12-13
**Authority:** `plans/architecture/STRATEGY_API_TARGET_ARCHITECTURE.md` v1.0.0 (APPROVED), §6
**Depends on:** R3 acceptance; R2 DONE

## Scope
- Consolidate parameter declaration, normalization, validation, resolution and patching in `packages/corex-strategy-engine/src/params/`.
- Preserve `ParamSchema` and `ParamResolver` compatibility/public facades.
- Provide effective values, per-key source, warnings, dialect version and resolution order.
- Keep live and backtest resolution on the package-owned resolver.

## Implementation evidence
- Added schema validation for unknown types/constraints and invalid enum/step declarations.
- Added stale-saved provenance (`stale-dropped`) and normalization warnings.
- Added resolution dialect version and resolution order.
- Added `required` to serialized editor/schema metadata and enforced required values in patch application.
- Preserved atomic runtime patch behavior: no strategy params are committed when `applyPatch.valid` is false.

## Verification
- Package focused contract/parameter run: 4 suites / 173 tests PASS.
- Engine patch/runtime run: 2 suites / 6 tests PASS.
- Earlier package/engine parameter run: 6 suites / 187 tests PASS and 3 suites / 20 tests PASS.
- Manifest regeneration: API 1.0.0, 73 members, 50 indicators, fingerprint `sha256:c15d4d735008b298f69e5459abbd95ca42cd0a8f25340c23774b66d7b64f82bd`.

## Remaining acceptance work
- Live-start and backtest integration precedence/stale-key parity tests.
- Persisted stale-key reconciliation policy; no schema migration is authorized for R4.
- Runtime hot-swap source audit; no database I/O in `Strategy.updateParams`.
- Add step-snap edge assertions and serialized-required frontend acceptance coverage.

## Handoff
- 2026-12-13: implementation is coherent and focused tests pass. R4 must remain gate-blocked until R3 owner acceptance is recorded by Owen. The next implementation pass is to add live/backtest parity tests and persisted stale-key reconciliation only after R3 is reconciled.
