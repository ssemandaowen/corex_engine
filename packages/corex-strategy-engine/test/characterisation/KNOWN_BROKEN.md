# S0 Non-Finite / Never-Ready Indicator Scan

Measured results only. Run: `npm test -- test/characterisation/s0-non-finite-scan.test.js`
(or via the full `npm test` suite). Fixture: 400 deterministic OHLCV bars (seed 20260101, mulberry32),
1m timeframe: random walk (bars 0-249), 40 strictly rising bars (250-289), 30 perfectly flat bars
(290-319), 20 zero-volume bars (320-339), random walk (340-399). Each registered indicator is driven
through the Strategy `indicators` static API with default parameters via `onBar`; `ctx.indicators` is
sampled at the final bar (bar 399).

## Measured non-finite output (final bar)

The following indicator fields were `NaN` or `Infinity`/`-Infinity` at the final bar (bar 399):

- `supertrend.value` = NaN
- `supertrend._prevFinalUpper` = NaN
- `supertrend._prevSuperTrend` = NaN
- `supertrend._upperBand` = NaN

No `Infinity` or `-Infinity` values were observed.

## Measured never-ready indicators

None. Every registered indicator reported `ready === true` by bar 399.

## Summary

- Indicators scanned: 50 (all types in `globalIndicatorRegistry`)
- Indicators with non-finite output: 1 (SuperTrend)
- Indicators never becoming ready: 0
- Unsupported indicators (cannot construct via Strategy API with default params): 0

These are report-only measurements. No expected failures are invented.
