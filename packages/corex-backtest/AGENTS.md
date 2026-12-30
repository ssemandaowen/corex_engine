# corex-backtest package rules

## Purpose
Pure backtesting domain core. HTTP, database, filesystem ownership, queues, authentication and scheduling remain in the engine.

## Dependency rules
- This package currently has zero runtime package dependencies and uses Node.js built-ins only. Keep CoreX engine, strategy and broker integrations behind injected ports; do not import engine aliases or application services.
- Do not import Express, pg, filesystem helpers, engine aliases, application config, or application services.
- Inject data, strategy, reporting and progress behavior through ports.
- Do not broaden strategy VM/require allow-lists. Strategy source retrieval, compilation and symbol binding remain with the existing engine resolver.
- Never pass a broker/driver object into user-authored strategy code or store it on the strategy instance. The adapter may provide only immutable account/position snapshots; strategy intents return through the injected execution port.
- Domain ownership is package-side: calendar resolution, canonical bar normalization, strategy lifecycle/callback adaptation, execution position state, SL/TP/trailing protections and mark-to-market equity. The engine supplies a `BacktestDriver` and physical I/O only; do not reimplement these in engine adapters.
- Fills, commissions, slippage, spread and cash accounting remain in the injected `BacktestDriver`.

## Contracts
- BacktestSpec is created only through resolveSpec().
- Specs and results are JSON-serialisable.
- Fractions remain fractions (0–1); timestamps and metric units must be explicit.
- Cancellation uses AbortSignal.
- Errors use stable codes and explicit retryable flags.

## Workflow
Read root AGENTS.md, plans/ROADMAP.md, plans/decisions.md and the active BT task before changing scope. Preserve unrelated dirty files. Never reset, clean, stash, or overwrite user work.
