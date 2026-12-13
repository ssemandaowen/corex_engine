# R6 — Performance and Scalability

**Status:** BASELINE RECORDED — NO PREMATURE HOT-PATH CHANGE
**Authority:** Target Architecture §10 and package hot-path boundaries.

## Baseline — 2026-12-13
Environment: Node.js v22.20.0, Windows, package-local measurement with module aliases bootstrapped.

- Contract lookup: 10,000 iterations / 1.410 ms / 0.141 µs per call (deep-frozen cached contract).
- Parameter resolution fixture: 10,000 iterations / 259.192 ms / 25.919 µs per call (integer period + string enum, default/saved/override).

## Findings
- Contract lookup is cache-backed and should remain cold-path only.
- Parameter resolution is appropriate for start/save/backtest boundaries; it must not be introduced into per-tick packet processing.
- `Strategy.updateParams` retains a no-op fast path and validates patches atomically before mutation/reseed.

## Remaining work
- Manifest JSON serialization/304 route measurement.
- Indicator catalog lookup scaling.
- Strategy authoring validation timing.
- Representative benchmark suite with stable thresholds only after environmental variance is characterized.
