# CoreX Forex Strategy API — Target Architecture Specification

**Document ID:** STRATEGY-API-TAS
**Version:** 1.0.0
**Date:** 2026-12-12
**Status:** **APPROVED (R1 complete)** — implementation authority for R2–R7
**Owner:** Owen Ssemanda / Apex Trait Ltd.
**Package owner:** `packages/corex-strategy-engine`
**Supersedes:** none. Reconciles the four existing descriptions (runtime implementation, hand-written manifest, validator rules, loader/compiler expectations).
**Evidence base:**
- `plans/reports/STRATEGY_API_STANDARDIZATION_RESEARCH.md` (preserved, unchanged)
- `plans/reports/R0_STRATEGY_API_RECONCILIATION.md`
- OpenCode investigation referenced by Owen (external; not committed — see OD-10)

**Normative keywords:** MUST, MUST NOT, SHOULD, SHOULD NOT, MAY are used as defined in RFC 2119.

---

## 0. Authority and change control

0.1 This specification is the **single implementation authority** for the Forex Strategy API. Every phase from R2 onward MUST trace its changes to a requirement ID in this document.

0.2 Where this specification conflicts with the runtime implementation, the hand-written manifest, the validator, package documentation, frontend code, or roadmap prose, the conflict MUST be resolved in favor of this specification, or this specification MUST be amended first.

0.3 Amendments require:
1. a written proposal with evidence;
2. an entry in `plans/decisions.md`;
3. Owen's approval;
4. a version bump of this document.

0.4 This document authorizes **no code change, deletion, migration, merge or database write**. It defines the target contract; implementation phases are separately scheduled.

0.5 R2 (runtime correctness and security) is scheduled by Owen's instruction of 2026-12-12. The two-open-workstream rule otherwise still applies to subsequent implementation phases.

---

## 1. Scope, non-goals and invariants

### 1.1 In scope

- The strategy authoring surface: module shape, statics, hooks, context, commands, helpers, aliases.
- The runtime contract: lifecycle, warmup, dispatch, fills, errors, shutdown, restart, recovery.
- The method registry: per-member ownership, signature, semantics, status, conformance.
- Parameters and settings: schema, resolution, provenance, scope, persistence, delegation, audit.
- Indicators: registry truth, configuration, readiness, update cadence, divergence status.
- The versioned machine-readable manifest and its derived views.
- Frontend consumption of the manifest.
- Performance and conformance gates.
- Migration and retirement gates.

### 1.2 Non-goals

This specification MUST NOT be read as authorization to:

- introduce a DSL or configuration language;
- add lifecycle hooks beyond the fixed five;
- add new strategy methods, context fields or commands;
- move risk out of the engine;
- change runtime identity, broker modes, the 5,000-candle cap or account scoping;
- introduce a new configuration framework, credential store or settings table;
- add dynamic package/plugin loading from user input;
- redesign the strategies UI;
- modify the database schema.

### 1.3 Locked invariants

| ID | Invariant |
|---|---|
| INV-01 | The CoreX engine and PostgreSQL are the only authorities for execution, accounts, risk and persistence. |
| INV-02 | Strategy code is server-side synchronous JavaScript. |
| INV-03 | Exactly five lifecycle hooks exist: `onStart`, `onBar`, `onTick`, `onFill`, `onStop`. |
| INV-04 | No EventEmitters and no per-packet heap allocation in the packet hot path. |
| INV-05 | One runtime instance is bound to one symbol; the host orchestrates multi-symbol work. |
| INV-06 | Runtime identity is owned by `RuntimeRegistry` and is opaque to the strategy. PAPER/LIVE account scoping and BACKTEST user scoping are not redefined here. |
| INV-07 | A strategy signal is not an order, acknowledgement or fill. |
| INV-08 | Strategies receive resolved parameters and market context only. They MUST NOT read environment variables, databases, files, sockets or credentials. |
| INV-09 | The contract has one package-owned source; no consumer hand-maintains a parallel list. |
| INV-10 | No claim of performance, security or implementation status is valid without a reproducible evidence artifact. |

---

## 2. Contract model — four views, one source

### 2.1 The four views

| View | Consumer | Question answered |
|---|---|---|
| **Runtime contract** | `Strategy`, `ContextBuilder`, `RuntimeLifecycle`, broker dispatch, tests | What executes, when, and with what payload? |
| **Authoring contract** | Strategy authors, package docs, template | What may a strategy declare and call? |
| **Editor metadata contract** | `front_end_next` Monaco, docs generator | What should the editor offer, hide, explain and validate? |
| **Parameter schema contract** | ParamSchema, settings UI, runtime resolution | What is a valid parameter value, and where does the effective value come from? |

These are **views of one source**, not four documents.

### 2.2 Single source

2.2.1 The package MUST own one contract source containing:
- the declared public surface (hooks, methods, helpers, aliases);
- per-member metadata (owner, signature, semantics, status, since, deprecation, conformance test, docs anchor);
- the parameter dialect;
- the indicator catalog derived from `IndicatorRegistry`;
- limits, security policy, compatibility and validation metadata.

2.2.2 The exact module layout is an implementation decision, but the source MUST live in `corex-strategy-engine` and MUST be consumable as a deterministic artifact. A recommended shape is `src/contract/` plus a generator invoked by tests/build; no new framework is implied.

2.2.3 Derivation rules:

| View | Derivation rule |
|---|---|
| Runtime | Introspect actual implemented prototypes and dispatch call sites; every entry MUST have `implemented: true` and a conformance test. |
| Authoring | Runtime view filtered to the documented author surface, plus documentation overlay. |
| Editor | Authoring view plus editor metadata (visible, snippet, deprecation message, docs anchor). |
| Parameters | `ParamSchema` dialect and declared strategy parameters; no separate editor dialect. |
| Indicators | `IndicatorRegistry` types and metadata; no second indicator list. |

2.2.4 A field that cannot be derived MUST have exactly one declared source and a drift test. Manual duplication of runtime facts in an editor, validator or document is forbidden.

### 2.3 Consumers

| Consumer | Required behavior |
|---|---|
| Package loader/compiler | Accept only the authoring surface defined here. |
| `Strategy` / `ContextBuilder` | Implement the runtime view; no undocumented callable surface. |
| `StrategyValidator` | Validate against the same contract; no checks for methods that do not exist. |
| `StrategyManifest` | Serialize the generated contract; no hand-written method arrays. |
| `GET /api/strategies/manifest` | Serve the generated artifact behind the existing auth guard. |
| `front_end_next` | Consume the artifact at runtime; no local list of methods or indicators. |
| CI | Fail on drift between contract, implementation, docs, manifest and editor coverage. |

---

## 3. Authoring contract

### 3.1 Module shape

| Rule | Requirement |
|---|---|
| AUTH-01 | A strategy is a CommonJS module exporting exactly one class extending the package `Strategy`. |
| AUTH-02 | `module.exports = ClassName`; browser-style `export default` is invalid. |
| AUTH-03 | The class name and export SHOULD match for diagnostics. |
| AUTH-04 | Only static declarations, imports required by the contract, and class methods are allowed at module scope. No top-level side effects. |
| AUTH-05 | Strategy source is trusted server-side code and is not a place for credentials, network clients, database access, filesystem access or broker clients. |

### 3.2 Static declarations

| Property | Type | Requirement |
|---|---|---|
| `symbols` | `string[]` | MUST be a non-empty array of symbol strings for activation. Empty is invalid. |
| `timeframe` | `string` | Bar timeframe such as `1m`, `5m`, `1h`. |
| `lookback` | number | Finite, positive, at most 100,000 bars. |
| `params` | object | Parameter schema in the dialect defined in §6. |
| `indicators` | object | Named indicator definitions in §8. |

3.2.1 Host configuration may supply symbol/timeframe/lookback. Static values are defaults. A host-supplied value MUST be validated by the same dialect.

3.2.2 An optional `static apiVersion` is **RESERVED** and MUST NOT be accepted until OD-07 is decided. In API v1 the engine declares compatibility; strategies are not required to declare a version.

### 3.3 Hooks — the fixed five

| Hook | Signature | Invocation | Return |
|---|---|---|---|
| `onStart` | `(ctx)` | Once per runtime instance, after warmup/state restore, immediately before the first selected data hook. Not called during warmup. | Ignored; SHOULD return nothing. |
| `onBar` | `(ctx, bar)` | Once per completed bar in candle-based mode. | `null` or a signal. |
| `onTick` | `(ctx, tick)` | Tick mode; see dispatch table §4.5. | `null` or a signal. |
| `onFill` | `(ctx, fill)` | Once per host-confirmed fill for this runtime. | `null`; a signal is invalid. |
| `onStop` | `(ctx)` | Once during teardown; idempotent; may run if `onStart` never ran. | Ignored. |

3.3.1 Hook return normalization: `null` and `undefined` mean "no action". Any other value MUST be a valid signal envelope (§3.5) or it is discarded with a typed diagnostic. A returned `Promise` is invalid (`STRATEGY_ASYNC_HOOK`) and is not awaited.

3.3.2 No other author hook exists. In particular:
- `next` is **not** part of the contract and MUST NOT appear in any manifest, editor suggestion or validator rule.
- `onMarketData` is the host dispatch entry point, not an author hook. Overriding it does not create a sixth lifecycle hook.
- `generateSignal` is not a canonical hook. If retained, it is a deprecated alias and MUST be hidden from the editor.

### 3.4 Context object

The context is one persistent object refreshed per packet. Fields are read-only except the documented command methods.

| Member | Meaning | Availability |
|---|---|---|
| `ctx.symbol` | Current packet symbol or strategy default | Data/fill hooks |
| `ctx.price` | Current packet price; in `onFill`, the fill price | Data/fill hooks |
| `ctx.close` | Current close | Data hooks |
| `ctx.time` | Current packet timestamp; in `onFill`, fill time | Data/fill hooks |
| `ctx.isBar` | Whether the current packet is a bar | Data hooks |
| `ctx.barTime` | Current bar timestamp; non-bar packets use the current completed bar time or zero | Data hooks |
| `ctx.position` | Package-local position snapshot: side, entryPrice, size, unrealizedPnL | Always |
| `ctx.engine` | Runtime mode, `barsReceived`, connected flag | Always |
| `ctx.params` | Resolved parameter values | Always |
| `ctx.state` | `StrategyStateStore` instance | Always |
| `ctx.indicators` | Named indicator instances | Always |
| `ctx.ta` | TA helpers | Always |
| `ctx.util` | Utility helpers | Always |
| `ctx.hasBars(count?, symbol?)` | History guard | Data hooks |
| `ctx.requireBars(count?, indicatorName?, symbol?)` | History + indicator readiness guard | Data hooks |
| `ctx.plot(name, value)` | Telemetry plot | Any hook |
| `ctx.mark(name, message)` | Timestamped telemetry marker | Any hook |
| `ctx.go.long/short/scale` | Entry command | Data hooks |
| `ctx.flat` | Flat command | Data hooks |
| `ctx.go.protect` | Protection intent (see OD-03) | Data hooks |

3.4.1 `ctx.position` and the package-local position manager are **not** the authoritative account ledger. R2 MUST preserve this distinction.

3.4.2 Adding a context field is an API change and is forbidden until the existing surface is reconciled and Owen approves it.

### 3.5 Signal and command contract

3.5.1 Every action is one normalized intent envelope. The envelope MUST at minimum identify its type, side, symbol, quantity and price source, and MAY carry protection levels. The exact field names are fixed by R2 after inspecting the existing `_createSignal` output; they are not invented here.

3.5.2 Canonical commands:

| Command | Semantics |
|---|---|
| `ctx.go.long(qty?, price?)` | Long entry intent; defaults qty 1 and `ctx.close`. |
| `ctx.go.short(qty?, price?)` | Short entry intent; defaults qty 1 and `ctx.close`. |
| `ctx.go.scale(qty?, price?)` | Long entry with scaling allowed. The host may still reject scaling. |
| `ctx.flat(qty?, price?)` | Flat/close intent. |
| `ctx.go.protect({sl?, tp?, trailPct?})` | Protection intent for the current symbol. OD-03 decides whether this remains a standalone intent or becomes fields on entry/exit envelopes. |

3.5.3 A signal is advice to the host execution pipeline. It is not an order, acknowledgement or fill. Only `onFill` reflects a confirmed fill.

3.5.4 Protection levels MUST be validated by the host (positive prices, side compatibility). The strategy package MUST NOT route orders or perform authoritative risk checks.

### 3.6 Helpers and methods

3.6.1 The generated method registry (§5) is the authoritative list. This specification does not hand-copy it, because doing so would recreate the duplication problem.

3.6.2 Categories that MUST be classified:
- lifecycle hooks;
- signal helpers (`entryLong`, `entryShort`, `exitLong`, `exitShort`, `exitAll`, `flipToLong`, `flipToShort`);
- data helpers (`series`, `getActiveCandle`, `getLatestCandle`);
- telemetry (`getPlotDelta`, `plot`, `mark`);
- parameter management (`updateParams`);
- position state (`pos`);
- convenience aliases (`buy`, `sell`, `exit`, `long`, `short`, `close`);
- dispatch internals (`onMarketData`, `_processData`, shadow hooks) — internal, never editor-visible.

3.6.3 A public inherited member that is not classified MUST fail the contract coverage test. Default is **deny** for editor exposure.

### 3.7 Alias and deprecation policy

| Surface | Status in API v1 | Editor | Removal |
|---|---|---|---|
| `entryLong/entryShort/...` | Canonical | Visible | — |
| `buy/sell/exit/long/short/close` | Deprecated alias | Hidden | Only after the deprecation window in §9.8 |
| `generateSignal` | Deprecated if retained | Hidden | Same gate |
| `onMarketData` | Internal dispatch | Hidden | Never author-facing |
| `next` | Does not exist | Must not appear | Already absent from runtime contract |

3.7.1 Deprecated aliases MUST continue to execute until removal. They MUST carry `deprecated: true`, a replacement, and a deprecation message in the manifest.

### 3.8 Syntax and safety rules for authoring

| Rule | Requirement |
|---|---|
| SYN-01 | Hooks MUST be synchronous. No `async`, `await`, generators or Promise-returning hooks. |
| SYN-02 | No `require`/`import` in strategy body except the package import shown by the template. |
| SYN-03 | No `eval`, `Function`, dynamic code generation or prototype escapes. |
| SYN-04 | No `process`, `fs`, `net`, `http(s)`, `child_process`, `worker_threads`, timers or sockets. |
| SYN-05 | Loops MUST be statically bounded by declared parameters/constants; no unbounded or history-wide scans per packet. |
| SYN-06 | Decisions SHOULD be deterministic from `ctx` data; wall-clock and randomness MUST NOT drive trading decisions. |
| SYN-07 | No mutation of globals, prototypes or other runtimes' state. |
| SYN-08 | No secrets, database queries, provider clients or broker clients in strategy source. |

These rules are authoring rules and MUST be enforced by the shared validator wherever the validator can enforce them. A rule that cannot be enforced statically MUST be documented as a review requirement, not silently claimed as sandboxed.

---

## 4. Runtime contract

### 4.1 Ownership

| Owner | Responsibility |
|---|---|
| Package | Strategy class, context, indicators, params, state, plots, signal construction. |
| Engine | Compilation/loading, ownership checks, runtime lifecycle, data selection, execution authority, risk, persistence, transport. |
| Broker adapters | External connections, order routing, acknowledgements, fills. |
| Strategy | Deterministic decisions from the supplied context only. |

### 4.2 Identity

4.2.1 `RuntimeRegistry` is the single owner of runtime identity. The contract treats the identity as an opaque `runtimeId`.

4.2.2 PAPER/LIVE identity is account-scoped and BACKTEST is user-scoped per existing locked package guidance. This specification does not redefine the concatenation.

4.2.3 A second registry of active strategies is forbidden. The dormant worker path's private map MUST be removed before the worker path is ever wired to anything real.

### 4.3 Lifecycle states

The observable lifecycle MUST be consistent with `RuntimeRegistry` status. Exact enum spelling is an implementation detail, but these transitions MUST exist:

```text
DEFINED -> STARTING -> WARMING -> ACTIVE
                             \-> DEGRADED (warmup incomplete)
ACTIVE|DEGRADED -> STOPPING -> STOPPED
any -> FAILED (compile, validation, provider, or unrecoverable runtime error)
STOPPED -> STARTING (explicit restart only)
```

Requirements:

| ID | Requirement |
|---|---|
| RT-01 | `onStart` fires exactly once, after warmup and state restore, before the first data hook. It does not fire during warmup and does not fire for a runtime that never receives a packet. |
| RT-02 | Warmup MUST pre-roll both candle history and configured indicators so that indicators whose required history is available report `ready === true` at `onStart`. |
| RT-03 | Warmup failure MUST NOT throw `ReferenceError` or surface provider internals to the strategy. The runtime MUST either cold-start in a degraded state or fail with a typed diagnostic, according to host policy. |
| RT-04 | `onStop` fires at most once per runtime and is idempotent. It may run without a preceding `onStart`. |
| RT-05 | No hook is invoked after `STOPPING` begins, except the final `onStop`. |

### 4.4 Warmup

4.4.1 Warmup MUST fetch completed bars through the runtime-owned data provider and ingest each bar through the **same completed-bar path** used live, so data manager and indicators advance exactly as they would on a live bar.

4.4.2 Warmup MUST NOT invoke `onStart`, `onBar`, `onTick` or produce signals/plots/marks for historical bars unless a future, separately approved feature explicitly adds it.

4.4.3 Warmup MUST honor abort/cancellation and MUST clear its timer/listener footprint on completion, failure or stop.

4.4.4 State snapshot restore MUST occur before `onStart`. Indicator state is reconstructed by warmup; the state store remains key-value strategy state unless a future approved feature adds indicator snapshotting.

4.4.5 Partial warmup is allowed. When available history is less than requested, the runtime MUST record the truncation and remain `DEGRADED`; it MUST NOT claim full readiness.

4.4.6 Warmup errors MUST be logged without secrets and MUST NOT be thrown to user strategy code.

### 4.5 Packet dispatch

4.5.1 The host MUST use one dispatch entry (`onMarketData`) and MUST NOT call shadowed user hooks directly.

4.5.2 Exactly one user data hook is selected per accepted packet:

| Packet | Candle-based | `onBar` declared | `onTick` declared | Hook |
|---|---|---|---|---|
| Completed bar | yes | yes | any | `onBar` |
| Completed bar | yes | no | yes | `onTick` (documented fallback) |
| Completed bar | no | yes | any | `onBar` |
| Tick | yes | any | any | none (host aggregates into the active candle) |
| Tick | no | any | yes | `onTick` |
| Tick | no | any | no | none |

The bar-packet fallback to `onTick` is OD-02. Until decided, R2 MUST preserve current behavior and document it.

4.5.3 Indicators MUST advance exactly once per completed bar. A packet MUST NOT cause a second advance through a second hook or a duplicate ingestion. Tick-mode indicators advance per tick only when their registered update mode supports ticks.

4.5.4 Hook execution for one runtime MUST be serialized. If a feed can re-enter, the runtime MUST queue with a bounded depth and a defined drop/error policy; overlapping hook executions for the same runtime are forbidden.

4.5.5 The 2-second broker dispatch race is not part of the strategy contract. If a timeout remains, it MUST either cancel the underlying operation (AbortSignal) or be explicitly documented as non-cancellable, with no state mutation after timeout. An orphaned promise MUST NOT emit signals, plots or fills late.

4.5.6 `ctx.hasBars` / `ctx.requireBars` MUST check completed-bar history. `requireBars`' second argument is an indicator key, not a label.

### 4.6 Fills

| ID | Requirement |
|---|---|
| RT-06 | The host MUST dispatch `onFill` exactly once per host-confirmed fill for the runtime. |
| RT-07 | The fill payload MUST include symbol, side, quantity, fill price, fill time and any available order/fill identifiers; the original fill object is passed through. |
| RT-08 | `onFill` context MUST be built from the fill symbol, fill time (or current-time fallback) and fill price. |
| RT-09 | Fills MUST NOT be synthesized by the package. A signal, acknowledgement or order acceptance is not a fill. |
| RT-10 | Fill handling MUST be idempotent per fill identifier where the host provides one. |
| RT-11 | `onFill` errors MUST be isolated and MUST NOT corrupt the position manager or crash the runtime. |

Backtest fill dispatch is OD-04. The default target is parity with paper/live: simulated fills SHOULD dispatch `onFill`.

### 4.7 Shutdown, restart and recovery

| ID | Requirement |
|---|---|
| RT-12 | Stop sequence MUST be: stop intake, drain bounded in-flight work, call `onStop`, await state flush with a bounded timeout, destroy broker/feed handles, remove listeners/timers/subscriptions, remove the registry entry, publish final status. |
| RT-13 | Stop MUST be idempotent and MUST leave zero timers, listeners, provider subscriptions or broker handles owned by the runtime. |
| RT-14 | `engine.stop()` MUST stop every active runtime, not only the market feed. |
| RT-15 | Restart MUST use the same runtime identity, clear stale backoff timers, and resume dispatch after reactivation. |
| RT-16 | Recovery MUST honor the registry result; an explicitly stopped runtime MUST NOT be resurrected by a recovery timer. |
| RT-17 | State flush MUST be awaited or explicitly acknowledged; fire-and-forget flush is not sufficient for recoverability. |

### 4.8 Errors, diagnostics and async policy

| ID | Requirement |
|---|---|
| RT-18 | A thrown hook error MUST be caught, attributed to the runtime and hook, counted, and MUST NOT produce a partial signal. |
| RT-19 | An invalid hook return MUST be discarded with a typed diagnostic. |
| RT-20 | A Promise return MUST be rejected with `STRATEGY_ASYNC_HOOK`; the engine MUST NOT await it. |
| RT-21 | Compile/validation failure MUST prevent activation. |
| RT-22 | Diagnostic codes MUST be stable, documented and included in the manifest. Line/column MUST be provided where available. |
| RT-23 | Strategy execution MUST NOT perform blocking I/O. Because synchronous code cannot be preempted, the contract MUST NOT claim a hard execution timeout unless the code runs in an isolatable process. |

Minimum diagnostic families (codes finalized in R2):
- compile/load errors;
- validation errors;
- warmup failures/degradation;
- hook exceptions;
- invalid signals/returns;
- async-hook violations;
- dispatch timeout;
- provider failures;
- state persistence failures;
- unsupported/deprecated surface usage (development warning).

### 4.9 Backtest parity

4.9.1 The backtest adapter MUST honor the same hook order, warmup, indicator update cadence and context semantics as paper/live for the strategy surface.

4.9.2 Documented differences (no network, simulated broker, deterministic clock) MUST be listed in the manifest.

4.9.3 The 5,000-candle global backtest cap is unchanged and outside this contract.

---

## 5. Method registry contract

### 5.1 Entry schema

Every public member in the contract MUST have one entry:

| Field | Type | Meaning |
|---|---|---|
| `id` | string | Stable identifier, e.g. `hook.onBar`, `method.entryLong`, `ctx.go.long`. |
| `name` | string | Exact callable/field name. |
| `kind` | enum | `hook`, `method`, `command`, `contextField`, `helper`, `static`. |
| `owner` | string | Owning module path in the package. |
| `signature` | string | Human-readable signature. |
| `summary` | string | One-line purpose. |
| `semantics` | string | Normative behavior, defaults, side effects, errors. |
| `implemented` | boolean | MUST be `true` for every callable entry. |
| `implementationStatus` | enum | `verified`, `verified-with-divergence`, `deprecated`. No "planned" value exists. |
| `stability` | enum | `stable`, `experimental`, `deprecated`. |
| `since` | string | API version introduced. |
| `deprecated` | boolean | Deprecation flag. |
| `replacedBy` | string \| null | Canonical replacement. |
| `conformanceTest` | string | Test ID that proves the entry. |
| `docsAnchor` | string | Documentation anchor. |
| `editor` | object | `{visible, snippet?, docs, deprecationMessage?}`. |

### 5.2 Rules

| ID | Requirement |
|---|---|
| MTH-01 | The registry is generated/verified against the implementation; it is not hand-copied. |
| MTH-02 | Every callable entry MUST have a conformance test. Missing test = CI failure. |
| MTH-03 | Every entry MUST name its owner module. A member owned by the engine MUST NOT appear in the package contract. |
| MTH-04 | Entries that do not exist in code MUST NOT appear. `next` is removed. |
| MTH-05 | A deprecated entry MUST have `replacedBy` and a deprecation message. |
| MTH-06 | Internal dispatch members (`onMarketData`, `_processData`, shadow hooks) MUST be `editor.visible: false` and MUST NOT be suggested to authors. |
| MTH-07 | The validator MUST use the same registry; it MUST NOT require nonexistent members such as `safeRule` or a literal `isWarmedUp()`. |
| MTH-08 | The editor MUST render only `editor.visible` entries. |

### 5.3 Initial reconciliation

Before R2 implementation, every current public member MUST be classified as one of:

- **canonical** — documented, tested, editor-visible;
- **deprecated** — retained, hidden, removal-gated;
- **internal** — dispatch/plumbing, never author-facing;
- **removed** — not in code and not in the contract.

The 40-entry legacy manifest is superseded and MUST NOT be used as a checklist. The generated registry is the checklist.

---

## 6. Parameter contract

### 6.1 Dialect v1

Types: `integer`, `number` (alias `float`), `boolean`, `string`, `array`, `object`.

Constraints:

| Constraint | Applies to | Rule |
|---|---|---|
| `default` | all | Initial value when no saved/override value exists. |
| `min`/`max` (aliases `minimum`/`maximum`) | numeric | Bounds, inclusive. |
| `step` | numeric | Snap to step before bounds check. |
| `enum` | scalar | Exact allowed values. |
| `required` | all | Reject missing/null. |
| `minLength`/`maxLength` | string/array | Length bounds. |
| `pattern` | string | Regex constraint. |
| `label`/`description` | all | Authoring metadata. |

### 6.2 Validation and coercion

| ID | Requirement |
|---|---|
| PAR-01 | Integers reject fractional values after step snapping; no silent truncation. |
| PAR-02 | Types are not silently coerced across incompatible types; only explicitly allowed step snapping and documented numeric aliases are permitted. |
| PAR-03 | Unknown runtime override keys are errors. |
| PAR-04 | Stale saved keys are warnings, dropped from the effective value, and recorded in provenance. |
| PAR-05 | Unknown schema types or constraints fail validation at load. |

### 6.3 Resolution and provenance

Precedence, highest to lowest:
1. runtime override (authenticated, validated);
2. saved user value for the strategy;
3. schema default.

The resolved result MUST expose, to authorized server/UI consumers:
- effective values;
- per-key source (`default` | `saved` | `override`);
- warnings (stale keys, unknown keys, truncation);
- schema version/dialect version.

The strategy sees only `ctx.params` / `this.params`; it does not see provenance.

### 6.4 Apply semantics

| ID | Requirement |
|---|---|
| PAR-06 | `updateParams` validates the complete patch atomically. On failure, no key changes. |
| PAR-07 | On success, configured indicators whose periods changed MUST reseed from stored history. |
| PAR-08 | A change that cannot be applied safely to an ACTIVE runtime applies at next start; the chosen behavior MUST be declared per parameter or per runtime policy. |
| PAR-09 | The engine, not the strategy, persists runtime overrides. |
| PAR-10 | The schema endpoint and the editor MUST use the same dialect and schema serialization. |

---

## 7. Settings, scope, delegation and audit

### 7.1 Scope ownership

| Scope | Examples | Owner / storage | Strategy access |
|---|---|---|---|
| Platform/deployment | secrets, hosts, ports, infra limits | environment + `ConfigService` | none |
| System DB settings | defaults for limits/features | existing system settings repository | none |
| User | preferences, ownership | user settings/identity tables | none |
| Account | broker connections, credential references | `ConnectionsService` / account tables | none |
| Strategy definition | source, metadata, param schema | `strategies` | source only |
| Saved strategy params | per-user saved values | existing strategy param storage | resolved values only |
| Runtime | overrides, desired state, mode, symbol, account pin | `strategy_runtimes` | resolved values only |
| Broker/mode | execution configuration | engine/broker adapters | none |

### 7.2 Requirements

| ID | Requirement |
|---|---|
| SET-01 | Every setting has exactly one owning scope and one write path. Where current schema stores the same value twice, R4 MUST designate one source of truth; no untransactional dual-write. |
| SET-02 | Precedence follows the locked configuration layering (code invariants → environment → database → explicit scoped override). |
| SET-03 | Invalid trading/risk/execution settings fail closed. |
| SET-04 | Trading-affecting changes are auditable: who, what, old, new, scope, timestamp, reason, affected runtime/strategy/account/symbol. |
| SET-05 | Secrets and credential references MUST NOT appear in strategy source, parameters, manifest, diagnostics, plots or logs. |
| SET-06 | Multi-instance behavior (cache invalidation, restart recovery) MUST be defined per scope. |
| SET-07 | Apply timing (immediate, next start, restart, explicit reload) MUST be declared for every setting. |
| SET-08 | No new configuration framework, credential table or second vault. Reuse existing `ConfigService`, `SettingsRepository`, `SecretsVault`, `ConnectionsService`. |

### 7.3 Delegation boundary

- The frontend writes strategy metadata, schema-compatible parameter values and runtime commands only through authenticated engine APIs.
- The engine resolves, validates, persists and audits.
- The strategy package resolves parameter values but never persists them.
- Broker adapters receive validated configuration; they do not read strategy source.
- Strategies cannot delegate to shell, filesystem, network, database or other runtimes.

---

## 8. Indicator contract

| ID | Requirement |
|---|---|
| IND-01 | `IndicatorRegistry` is the only source of indicator types and metadata. |
| IND-02 | `static indicators` resolves types through the registry; unknown types fail initialization. |
| IND-03 | `periodKey` resolves from current parameter values; otherwise `period`; default 14. |
| IND-04 | `source` supports `open`, `high`, `low`, `close`, `volume`, `hl2`, `hlc3`, `ohlc4`; multi-input indicators receive required OHLCV fields. |
| IND-05 | `ready`, `value` and `prev` semantics are documented per indicator; `NaN` before readiness is explicit. |
| IND-06 | Bar-based indicators advance exactly once per completed bar, including warmup bars. |
| IND-07 | Parameter changes reseed configured indicators from stored history. |
| IND-08 | The current registry documents 50 package types. The generated catalog is authoritative; counts are not hand-maintained. |
| IND-09 | Mathematical divergences are recorded per indicator (`KNOWN_ISSUES`) and surfaced as `verified-with-divergence`; registration alone never implies parity. |
| IND-10 | The editor MAY offer registry types for `static indicators`. The broader `technicalindicators` list MUST NOT be presented as available strategy indicators. |

---

## 9. Manifest contract v1

### 9.1 Purpose

The manifest is the machine-readable, versioned projection of the contract. It is not a second source of truth and it is not a hand-written list.

### 9.2 Identity and versioning

| Field | Meaning |
|---|---|
| `manifestSchemaVersion` | Semver of the JSON structure. |
| `apiVersion` | Semver of the strategy-facing contract. MAJOR = breaking/removal; MINOR = additive canonical surface; PATCH = docs/fixes. |
| `packageVersion` | Semver of `corex-strategy-engine`. |
| `sourceFingerprint` | Deterministic hash of the contract source. |
| `generatedFrom` | Package name + commit reference when available; no wall-clock timestamp. |
| `status` | `draft` / `stable` / `deprecated`. |

### 9.3 Required sections

```json
{
  "manifestSchemaVersion": "1.0.0",
  "apiVersion": "1.0.0",
  "packageVersion": "<from package.json>",
  "sourceFingerprint": "sha256:<hex>",
  "generatedFrom": { "package": "corex-strategy-engine", "commit": null },
  "status": "draft",
  "limits": {
    "maxLookbackBars": 100000,
    "backtestCandleCap": 5000
  },
  "lifecycle": {
    "hooks": ["onStart", "onBar", "onTick", "onFill", "onStop"],
    "dispatchEntry": "onMarketData",
    "candleBasedDefault": true
  },
  "hooks": [
    {
      "id": "hook.onFill",
      "name": "onFill",
      "kind": "hook",
      "owner": "src/Strategy.js",
      "signature": "(ctx, fill) => void",
      "summary": "Handle a host-confirmed fill.",
      "semantics": "Exactly once per confirmed fill; not a signal source.",
      "implemented": true,
      "implementationStatus": "verified",
      "stability": "stable",
      "since": "1.0.0",
      "deprecated": false,
      "replacedBy": null,
      "conformanceTest": "conformance.onFill.dispatch",
      "docsAnchor": "AUTHORING_GUIDE.md#5-lifecycle-hooks-and-timing",
      "editor": { "visible": true, "snippet": "onFill(ctx, fill) {\\n  \\n}" }
    }
  ],
  "methods": [],
  "context": [],
  "commands": [],
  "params": {
    "dialectVersion": "1.0.0",
    "types": ["integer", "number", "float", "boolean", "string", "array", "object"],
    "constraints": ["default", "min", "max", "step", "enum", "required", "minLength", "maxLength", "pattern"],
    "resolution": ["override", "saved", "default"]
  },
  "indicators": {
    "registrySource": "src/IndicatorRegistry.js",
    "types": [],
    "divergences": []
  },
  "validation": {
    "validator": "src/validation/StrategyValidator.js",
    "diagnostics": []
  },
  "security": {
    "trustModel": "trusted-server-side",
    "sandboxed": false,
    "forbidden": ["require", "import", "eval", "Function", "process", "fs", "net", "http", "https", "child_process", "worker_threads", "timers"]
  },
  "performance": {
    "status": "unmeasured",
    "evidence": null
  },
  "compatibility": {
    "supportedApiVersions": ">=1.0.0 <2.0.0",
    "deprecationWindow": "one MINOR apiVersion plus migration evidence"
  },
  "docs": []
}
```

The empty arrays above are illustrative only; the generated artifact MUST populate them from source.

### 9.4 Method entry example

```json
{
  "id": "method.entryLong",
  "name": "entryLong",
  "kind": "method",
  "owner": "src/StrategyRuntimeUtils.js",
  "signature": "entryLong(qty, price, opts?) => Signal",
  "summary": "Create a long entry signal and update local position state.",
  "semantics": "Does not place an order; host execution owns routing and fills.",
  "implemented": true,
  "implementationStatus": "verified",
  "stability": "stable",
  "since": "1.0.0",
  "deprecated": false,
  "replacedBy": null,
  "conformanceTest": "conformance.entryLong.signal",
  "docsAnchor": "AUTHORING_GUIDE.md#9-trade-intents-and-position-helpers",
  "editor": { "visible": true, "snippet": "entryLong(${1:qty}, ${2:price})" }
}
```

### 9.5 Determinism and integrity

| ID | Requirement |
|---|---|
| MAN-01 | Output is deterministic: stable key/array ordering, no timestamps, no request-specific data. |
| MAN-02 | `sourceFingerprint` changes when any contract fact changes. |
| MAN-03 | Tests compare generated output to the implementation, validator, editor coverage and docs anchors; drift fails CI. |
| MAN-04 | The manifest MUST NOT expose a method that fails introspection or lacks a conformance test. |
| MAN-05 | The manifest contains no secrets, user data, runtime data or account data. |

### 9.6 Transport

| ID | Requirement |
|---|---|
| MAN-06 | The existing authenticated strategy route (`GET /api/strategies/manifest`) serves the artifact. Preserve the auth guard. |
| MAN-07 | Serve an ETag/content hash and permit HTTP caching; no client polling loop. |
| MAN-08 | The frontend fetches on load and when the package version changes; it does not rebuild lists locally. |
| MAN-09 | Unknown fields are ignored by older clients within the same MAJOR schema version. |

### 9.7 Compatibility

| ID | Requirement |
|---|---|
| MAN-10 | The engine declares `supportedApiVersions`. Strategies are not required to declare a version in v1. |
| MAN-11 | Additive canonical entries bump MINOR; semantic changes or removals bump MAJOR. |
| MAN-12 | Deprecated entries remain callable for the deprecation window and are hidden from the editor. |
| MAN-13 | The manifest MUST report known divergences rather than silently promoting them to verified. |

### 9.8 Deprecation window

An alias or surface is deprecated for at least one MINOR `apiVersion` and one published migration note with consumer evidence. Removal is permitted only at the next MAJOR `apiVersion`. Removal without that evidence is a contract violation.

---

## 10. Runtime correctness, security and validation acceptance requirements

These are acceptance criteria, not suggestions. Each requires a test/evidence artifact on a **named commit**.

### 10.1 Runtime correctness

| ID | Acceptance requirement | Evidence |
|---|---|---|
| RC-01 | `onFill` is dispatched exactly once per confirmed fill, with the documented payload/context. | Integration test with a confirming broker. |
| RC-02 | Configured EMA/ATR are `ready` at `onStart` when warmup history ≥ required period. | Warmup test with fixture history. |
| RC-03 | Warmup provider failure cold-starts or fails with a typed diagnostic; no `ReferenceError`; no provider internals leaked. | Failure-injection test. |
| RC-04 | `onStart` ordering: after warmup/state restore; exactly once; not during warmup. | Ordering trace test. |
| RC-05 | Stop leaves zero owned timers, listeners, subscriptions and broker handles; stop is idempotent. | Handle/leak audit test. |
| RC-06 | `engine.stop()` stops all runtimes; no new starts accepted after stop. | Engine lifecycle test. |
| RC-07 | Restart resumes dispatch under the same identity and clears stale backoff timers. | Restart test. |
| RC-08 | Indicators advance exactly once per completed bar, including tick-only strategies on bar packets. | Indicator counter test. |
| RC-09 | Hook exceptions are isolated; no partial signal; runtime remains observable. | Fault-injection test. |
| RC-10 | Promise-returning hooks are rejected with `STRATEGY_ASYNC_HOOK`. | Async-hook test. |
| RC-11 | State flush is awaited/acknowledged; recovered state is available before `onStart`. | Restart/recovery test. |
| RC-12 | Per-runtime hook execution is serialized with bounded queueing. | Concurrency test. |
| RC-13 | Backtest parity: hook order, warmup and indicator cadence match paper/live for the strategy surface. | Parity fixture test. |
| RC-14 | Dispatch timeout cannot mutate runtime state after expiry; cancellation or non-cancellable status is documented. | Timeout test. |

### 10.2 Security

| ID | Acceptance requirement | Evidence |
|---|---|---|
| SEC-01 | An explicit threat model for strategy source (trusted vs untrusted) is written and approved before any untrusted-execution claim. | Signed threat model. |
| SEC-02 | The worker path either remains unwired/disabled or enforces the same scanner, hash, safe-instance construction and registry as the in-process path. | Security test + code trace. |
| SEC-03 | No second active-strategy registry exists in any wired path. | Registry ownership test. |
| SEC-04 | Secrets cannot enter strategy source, params, manifest, diagnostics, plots or logs. | Redaction test / review. |
| SEC-05 | Forbidden APIs from SYN-02..SYN-04 are blocked by the shared validator where statically detectable; non-detectable risks are documented, not claimed as sandboxed. | Validator test matrix. |
| SEC-06 | No strategy method, context field or manifest entry grants filesystem, network, process, database or timer access. | Contract review + conformance. |
| SEC-07 | The manifest route remains authenticated; no strategy data crosses tenant/user boundaries. | Auth route test. |

### 10.3 Validation

| ID | Acceptance requirement | Evidence |
|---|---|---|
| VAL-01 | Validator rules are generated from the contract; no checks for nonexistent members. | Validator/contract parity test. |
| VAL-02 | Diagnostics expose stable codes and line/column where available; invalid save returns 422. | API test. |
| VAL-03 | Editor diagnostics and server validation use the same rules. | Shared-validator test. |
| VAL-04 | Unknown statics, invalid hook signatures, async hooks and forbidden syntax are reported with actionable messages. | Validator suite. |

---

## 11. Frontend contract

| ID | Requirement |
|---|---|
| UI-01 | `front_end_next` fetches the manifest and treats it as the only source for hooks, methods, context, commands, params, indicators, limits and diagnostics metadata. |
| UI-02 | Monaco completion/hover/snippets/markers are generated from the manifest. No hardcoded CoreX method or indicator list. |
| UI-03 | Deprecated and internal entries are hidden from completion; deprecated entries show a replacement message. |
| UI-04 | Parameter controls are generated from the parameter schema; no editor-side dialect. |
| UI-05 | Validation remains server-authoritative; the client never approves source locally. |
| UI-06 | Runtime actions (start/stop/restart/params) use authenticated engine APIs; the frontend is not an execution or risk authority. |
| UI-07 | The legacy `front_end` MUST be frozen from new feature work; its invented endpoints MUST NOT be used as contract evidence. |
| UI-08 | `front_end_next/` MUST be committed (or explicitly declared out of scope) before its behavior is used as acceptance evidence. |

---

## 12. Performance and conformance gates

| ID | Requirement |
|---|---|
| PERF-01 | An end-to-end benchmark harness MUST measure packet → hook → signal → `broker.handle` for representative runtimes/symbols/modes. |
| PERF-02 | A reproducible baseline artifact MUST record machine, Node version, commit, dataset and p50/p95/p99 latency, throughput, allocations/GC and memory. |
| PERF-03 | No performance claim (including worker-pool penalties) may be published without a committed artifact. The missing cost analysis is not evidence. |
| PERF-04 | Budgets are set **after** the baseline, not before; exceeding a budget requires explanation and approval. |
| PERF-05 | The hot path remains free of EventEmitters and per-packet heap allocation; regressions require evidence. |
| PERF-06 | Contract generation, manifest serving and editor work MUST NOT run in the packet hot path. |
| PERF-07 | Backtest and live benchmarks are separate; one does not prove the other. |
| PERF-08 | Performance tests are repeatable in CI or in a documented controlled workstation procedure; flaky numbers are not gates. |

---

## 13. Ownership and dependency rules

| ID | Rule |
|---|---|
| OWN-01 | `corex-strategy-engine` owns the contract source, Strategy, context, params, indicators, state, plots and validation. |
| OWN-02 | The engine owns orchestration, identity, data selection, execution authority, risk, persistence and transport. |
| OWN-03 | The package MUST NOT import engine services, broadcasters, databases or provider clients. |
| OWN-04 | The engine MUST consume the package's public contract; it MUST NOT duplicate method/indicator lists. |
| OWN-05 | The frontend consumes the contract over HTTP; it MUST NOT import package internals. |
| OWN-06 | Broker adapters own protocol behavior; they MUST NOT read strategy source. |
| OWN-07 | No new global `utils/` strategy modules. Migration follows the KEEP/MOVE/REPLACE/REMOVE/SHIM classification. |
| OWN-08 | A dormant or experimental path is not a contract surface and MUST NOT be documented as available. |

---

## 14. Migration and retirement gates

| Gate | Entry | Exit evidence |
|---|---|---|
| M0 — Authority | R0 complete | This specification signed off; amendment process active. |
| M1 — Classification | M0 | Every public member classified canonical/deprecated/internal/removed; no new methods. |
| M2 — Generated contract | M1 | One source generates runtime/authoring/editor/param views; drift tests green. |
| M3 — Runtime correctness | M2 | RC-01..RC-14 passing on a named commit. |
| M4 — Security | M3 | SEC-01..SEC-07 passing; worker path disabled or hardened; single registry. |
| M5 — Params/settings | M2 | PAR-*, SET-* implemented; provenance and audit verified. |
| M6 — Frontend | M2, M5 | UI-01..UI-08; manifest consumed; editor generated; `front_end_next` committed. |
| M7 — Performance | M3 | PERF-01..PERF-08; baseline artifact published. |
| M8 — Legacy retirement | M3, M4, M6, and stored-strategy compile proof | P4/P5 merge with compile-all evidence; deprecation windows honored; no orphan shims. |

**Phase mapping to Owen's sequence:** R1 = M0; R2–R3 jointly satisfy M1–M4 (contract classification/generation must precede runtime work); R4 = M5; R5 = M6; R6 = M7; R7 = M8.

Additional rules:

| ID | Rule |
|---|---|
| MIG-01 | The branch deletions on `engine/s0-safety-net` remain quarantined until M8 evidence exists. |
| MIG-02 | The roadmap P4/P5 rows remain `LATER` until a merged PR satisfies M8. |
| MIG-03 | No broad deletion, bulk move or blind rewrite is authorized by this specification. |
| MIG-04 | Legacy `front_end` is frozen, not extended; removal follows M6 and owner approval. |
| MIG-05 | Every removed surface must first be deprecated, hidden in the editor, and listed with a replacement. |
| MIG-06 | Stored strategies must compile before and after any removal; the evidence artifact is required. |
| MIG-07 | Records (roadmap, closeout docs, AGENTS, reports) are updated in the same PR as the accepted behavior change, not retroactively marked done. |

---

## 15. Traceability — research finding to requirement

| Finding (research/R0) | Requirement |
|---|---|
| `onFill` never dispatched | RT-06..RT-11, RC-01 |
| Warmup does not pre-roll indicators | RT-02, RC-02 |
| Warmup failure references boot-scoped variable | RT-03, RC-03 |
| `onStart` can precede usable state | RT-01, RC-04 |
| Double indicator advance for tick-only strategies | §4.5.3, RC-08 |
| `engine.stop()`/`restart()` incomplete | RT-12..RT-17, RC-05..RC-07 |
| Fire-and-forget state flush | RT-17, RC-11 |
| Uncancelable 2-second dispatch timeout | §4.5.5, RC-14 |
| Worker validation bypass / dual registry | SEC-02, SEC-03, §4.2.3 |
| Hand-written manifest: `next`, absent and wrong-owner entries | MTH-01..MTH-08, M2 |
| Validator requires nonexistent `safeRule` / literal `isWarmedUp()` | MTH-07, VAL-01 |
| Four disagreeing descriptions | §2, M2 |
| Manifest endpoint unused by frontend | UI-01, UI-02, MAN-06..MAN-08 |
| Monaco lacks CoreX completion | UI-02, UI-03 |
| Legacy editor teaches invented API | UI-07, MIG-04 |
| No end-to-end performance baseline | PERF-01..PERF-04 |
| Missing worker-pool cost artifact | PERF-03, R0 C-04 |
| Settings/provenance scattered | §7, PAR-03..PAR-05, SET-01..SET-07 |
| P4/P5 records vs branch state | MIG-01..MIG-03, M8 |
| CodeMirror vs Monaco record drift | R0 C-03, UI-08 |

---

## 16. Open decisions requiring Owen

| ID | Question | Proposed default | Blocks |
|---|---|---|---|
| OD-01 | Approve this specification as the implementation authority? | **APPROVED 2026-12-12** as `1.0.0`, with amendments allowed via §0. | Resolved |
| OD-02 | Should a bar packet fall back to `onTick` when `onBar` is absent? | Preserve current behavior and document it. | R2 |
| OD-03 | Is `ctx.go.protect` a standalone intent or protection fields on entry/exit signals? | Canonicalize protection fields on the signal envelope; keep `go.protect` only if the host supports it end-to-end. | R2/R3 |
| OD-04 | Must backtests dispatch `onFill` for simulated fills? | Yes, for hook parity. | R2/R3 |
| OD-05 | Manifest endpoint naming/versioning | Keep `GET /api/strategies/manifest`; version the payload with `manifestSchemaVersion`/`apiVersion`. | R2 |
| OD-06 | Worker pool: disable or harden? | Keep disabled until SEC-01..SEC-03 pass; do not wire. | R2 |
| OD-07 | Add optional `static apiVersion` to strategies? | Defer; engine declares compatibility in v1. | R3 |
| OD-08 | Deprecation window length | One MINOR `apiVersion` plus migration evidence; removal at next MAJOR. | R3/R7 |
| OD-09 | Legacy `front_end` disposition | Freeze now; remove after `front_end_next` is committed and accepted. | R5 |
| OD-10 | Preserve the OpenCode report | Commit it under `plans/reports/` or record its canonical location. | R1 closeout |
| OD-11 | Stored-strategy compile evidence access | Read-only export/counts provided by Owen or a designated operator. | R7 |
| OD-12 | Ownership of `Position` / position manager (roadmap D5) | Keep open; resolve during classification with broker usage evidence. | R3/R7 |

---

## 17. Sign-off

Approving this document means:

- [x] Accepting it as the single implementation authority for R2–R7.
- [x] Accepting that no new strategy methods are introduced until §5 classification is complete.
- [x] Accepting RC-01..RC-14 and SEC-01..SEC-07 as release acceptance requirements.
- [x] Accepting MIG-01..MIG-07 (no broad deletion; P4/P5 remain gated).
- [x] Accepting PERF-01..PERF-04 (no claims without artifacts).
- [ ] Confirming or deferring OD-02..OD-12 (still open; R2 proceeds on the proposed defaults).
- [x] Preserving the Qoder research report and the R0 reconciliation record; committing the OpenCode report (OD-10 still open).

**Approval record:**

| Date | Approver | Decision | Notes |
|---|---|---|---|
| 2026-12-12 | Owen Ssemanda | **APPROVED** | R1 complete; R2 started with no-deletion and no-new-methods constraints. |

Approved at `1.0.0`. OD-02..OD-12 remain open unless separately decided.
