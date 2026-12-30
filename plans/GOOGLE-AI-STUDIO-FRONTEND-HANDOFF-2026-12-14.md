# SUPERSEDED — use plans/GOOGLE-AI-STUDIO-ACCOUNT-MANAGEMENT-HANDOFF.txt

This 2026-12-14 handoff is retained as historical review context. Its plotting status and route notes are outdated; use the consolidated 2026-12-15 handoff above for current instructions and verified fixes.

# Google AI Studio Frontend Handoff — CoreX
**Date:** 2026-12-14  
**Purpose:** Update the active Google AI Studio frontend against the verified CoreX backend state.  
**Important:** The active frontend is the separate Google AI Studio project. `front_end_next/` in this repository is reference material only; do not treat it as the active application or overwrite it.

## 1. Verified repository state and integration boundaries

The local CoreX checkout is on branch `r2/runtime-correctness-and-security`, ahead of origin by 6 commits, with a heavily modified and untracked working tree. The worktree includes unrelated Accounting, Socket_X, account-management and strategy changes. Do not reset, clean, stash, overwrite, or reformat unrelated work.

The backend plotting work is **partially implemented, not accepted as complete**:
- `Strategy.js` captures optional `onPlot(ctx, bar)` separately from the five trading hooks.
- The five trading lifecycle hooks remain `onStart`, `onBar`, `onTick`, `onFill`, `onStop`.
- `ContextBuilder.buildPlotContext()` provides a restricted context with data fields, params, indicators, `ta`, `util`, history guards and `ctx.plot()`.
- `PlotBuffer` stores timestamped series, metadata, snapshots and deltas.
- `RuntimeLifecycle._warmup()` invokes the historical evaluator while ingesting history.
- `GET /api/run/:id/telemetry` (verify exact mounted route in the active server) returns candles and a `plotSnapshot` containing `series`, `seriesMetadata`, and `marks`.
- Existing live plot updates use `STRATEGY_PLOT_UPDATE`.

**Do not assume the plotting contract is ready to consume without backend coordination.** The following defects were found during review:
1. Historical warmup calls `_indicatorManager.updateIndicators(frame)`, then `_evaluatePlotHistorical([frame])`; the evaluator passes the same Frame to `buildPlotContext()`, which updates indicators again. This can advance each historical indicator twice per candle. Backend must fix and add a regression test before historical values are trusted.
2. The restricted context is shallowly frozen, and the hook is bound to the full Strategy instance. Strategy code may still reach instance internals through `this`; do not describe this as a secure sandbox. Backend must close this escape path or explicitly document the trust boundary.
3. Contract conformance currently fails. The checked-in generated manifest is stale relative to the registry; tests also report that `onPlot` is expected on `Strategy.prototype` but is undefined, and a docs-anchor mismatch. Do not claim contract generation is accepted.
4. The reference chart component currently renders overlay polylines only. Its frontend metadata model expects `pane: overlay | oscillator | histogram`, while the backend metadata currently emits `placement: overlay | pane` plus a pane name and `type`. These shapes must be reconciled. Dedicated oscillator panes and histogram rendering are not verified as complete.
5. The targeted command `npx jest packages/corex-strategy-engine/test/OnPlotHistorical.test.js packages/corex-strategy-engine/test/contract/contract-conformance.test.js engine/test/runtimeWarmupPreRoll.test.js --runInBand` returned exit code 1: OnPlotHistorical and runtimeWarmupPreRoll passed; contract-conformance failed (4 tests). Do not represent the entire plotting task as green.

Frontend should implement against a versioned/confirmed contract and handle the absence of plot metadata/snapshot gracefully. Do not invent payload fields.

## 2. Chart and plotting UX

### Main chart
- Render explicit strategy plots on the main Analysis chart, not only in an Inspector mini-chart.
- Overlay series (EMA/SMA/Bollinger/custom price-aligned values) share the candle plot and price scale when appropriate.
- Pane series create independent, horizontally time-aligned panels below price.
- Histogram series render bars; line and area series use their declared visual type.
- Multiple related outputs can share a pane/group (e.g. MACD line, signal line and histogram).
- Support series name, pane/group, scale bounds, color, thickness, visibility and display type.
- Provide per-series show/hide and style controls in the Inspector. Inspector controls visibility/configuration; the graph itself remains on the chart.
- Match plot points to candle timestamps. Do not stretch a partial live series across the full chart or invent missing values. Historical series should span available history from the first valid indicator output; warmup readiness gaps are legitimate.
- Keep live updates incremental and merge by runtime + series identity + timestamp, without duplicate points.
- On runtime selection and reconnect, load the latest server snapshot first, then merge subsequent deltas. Do not rely only on non-replayable WebSocket events.
- Keep runtime identities isolated when switching accounts/users/strategies. Clear stale chart state on identity change.
- Show clear empty/loading/error states when candles or plot history are unavailable.

### Contract mapping requirement
Before wiring the renderer, confirm with backend the canonical metadata fields and allowed values. Current implementation has a mismatch:
- Backend currently emits `placement: "overlay" | "pane"`, `pane: string`, `type: "line" | "histogram" | "area"`, `group`, `min`, `max`, `style`.
- Reference frontend currently normalizes `metadata.pane` as `overlay | oscillator | histogram` and supports only `line | histogram`.
Do not silently coerce a named pane such as `"Momentum"` into an overlay. Agree a canonical contract, then adapt the UI.

## 3. Account management — expand the workspace

The current reference UI has Overview, Accounts, Connectors, and Funds tabs. It already supports:
- Create PAPER/LIVE account identity.
- Set default account.
- Archive and restore account.
- List account accounting snapshot (balance, equity, margin, unrealized P&L, positions).
- Add/edit/revoke provider connections; credential fields remain masked.
- Read/update account risk settings through account settings endpoints.
- View paper cash movement history and deposit/withdrawal operations in backend routes.

The currently implemented account settings schema is extremely small: only `maxDrawdownPct` (0.1–100%, default 10%, applies to the next runtime) is defined in `TradingAccountSettingsService`. The frontend must render settings dynamically from the returned schema rather than hardcoding an assumption that many settings already exist.

### Required UI improvements
Create a proper account detail/settings workspace with sections:
1. **Identity:** label, account type, account ID, status, default selection, creation/update metadata. Allow editing the account label only if a backend update endpoint is confirmed; otherwise show it as unavailable and request the API addition rather than simulating it.
2. **Risk:** maximum drawdown and any future schema-driven settings. Display apply policy (e.g. next runtime), version and provenance. Handle 409 settings-version conflicts by reloading and showing the current value.
3. **Funds:** balance, equity, used/available margin, margin level, unrealized P&L, open positions and cash movement history.
4. **Connections:** provider list, add/edit/revoke, connection status/diagnostics, last checked time if supplied, and protected credential handling.
5. **Lifecycle:** archive/restore and a clearly separated reset workflow.
6. **Activity/audit:** deposits, withdrawals, settings changes, account lifecycle actions and runtime associations where backend data exists.

### Account reset — do not fake it
The reviewed backend does **not** expose a confirmed account reset endpoint through the current `front_end_next` account API. Accounting owns financial state; the PAPER broker driver's legacy `resetAccount()` returns false. LIVE account reset must never be offered as if CoreX can reset an external broker account.

Implement the UI only after backend defines a safe, explicit PAPER reset operation (likely a journaled reset/adjustment with audit record, confirmation, and policy for open positions/runtimes). The UI must:
- Distinguish reset balance/equity from deleting account identity.
- Require a typed confirmation and explain that it affects financial history.
- Block reset while active runtimes or open positions exist unless backend explicitly supports a safe settlement procedure.
- Show before/after values and an audit reference after success.
- Never expose reset for LIVE accounts unless a broker-specific supported operation is confirmed.
If the backend endpoint is absent, show the action as unavailable/coming after API support; do not call a legacy broker method.

### Other account editing
The reference API currently has create, set-default, archive, restore, connection create/update/revoke, accounting read, and connector catalog methods. It does not show a general trading-account rename/update API. Ask backend to add a validated account metadata update endpoint before enabling account label editing. Do not infer that connection editing equals account editing.

## 4. Strategy Builder — conversation history and outputs

The current reference `StrategiesPage` is a code workspace with strategy explorer, editor tabs, parameters, properties, diagnostics, runtime panel and activity panel. It does not provide a persistent AI conversation-history implementation. The repository search did not find a strategy chat/conversation API contract.

The active Google AI Studio frontend should provide a first-class **Strategy Assistant / Build History** area:
- Persist conversations per user and strategy (or explicitly scoped project) with stable conversation IDs.
- On reopening a strategy, show prior conversations and allow the user to select and continue one.
- Display messages in chronological order with role, timestamp, status and attachments/references.
- Preserve assistant explanations, user prompts, tool/action calls, tool results, generated code, diffs, validation diagnostics, test output and implementation summaries as distinct message/output types.
- Show tool execution lifecycle: queued/running/succeeded/failed/cancelled, duration, and concise result; expand to inspect full output.
- Keep generated code and assistant commentary distinct. A code change should be reviewable as a diff before applying.
- Associate each generated/modified strategy version with the conversation/message that produced it. Show saved version/checkpoint history and restore/compare where backend supports it.
- Allow search within conversation history and filter by strategy/date/output type.
- Support continuing a prior conversation without losing the current unsaved editor buffer.
- Provide clear states for loading, no history, unavailable history service, and failed persistence.
- Do not silently store chat only in browser memory/localStorage and imply it is durable or cross-device. If no backend conversation service exists, report the missing API and propose a backend contract before presenting persistence as complete.
- Do not invent tool outputs or claim that an operation happened unless its actual result is stored and shown.

### Conversation API gap to resolve
Before implementing durable history, inspect the active backend for a conversation/thread/message persistence API. None was identified in this repository review. If absent, propose a backend-owned contract for:
- list/create conversations scoped to authenticated user + strategy;
- append messages and tool events;
- fetch a conversation with pagination;
- persist generated artifacts/code revisions and their provenance;
- rename/archive/delete conversation under ownership checks.
All reads/writes must be user-scoped and strategy-scoped. Do not store credentials or secret connector values in messages or tool logs.

## 5. Integration and visual requirements
- Google AI Studio project is the active target. Do not modify repository `front_end_next` or legacy `front_end` unless Owen explicitly changes that instruction.
- Keep the current CoreX visual language, dense professional trading workspace, keyboard accessibility, responsive layout and dark/light theme support.
- Avoid adding large decorative cards. Prioritize useful controls, clear hierarchy and chart space.
- Preserve unsaved strategy editor content when navigating between chat, code, diagnostics and account panels.
- All account and conversation state must reset correctly when the authenticated user changes.
- Use backend responses as source of truth. No hardcoded account balances, risk settings, connector states, conversation history or fake success states.

## 6. Acceptance checklist for Google AI Studio
- [ ] Plot overlays render on price chart and align with candle timestamps.
- [ ] Separate panes render with shared time axis and independent value scales.
- [ ] Histograms and line/area styles render correctly.
- [ ] Plot metadata controls visibility, grouping, color, thickness and scale.
- [ ] Historical snapshot loads before live deltas; no duplicate or disconnected points.
- [ ] Reconnect and runtime/account switching restore only the selected runtime's plot state.
- [ ] Account detail includes identity, risk, funds, connections, lifecycle and activity sections.
- [ ] Account settings are schema-driven and show version/apply-policy information.
- [ ] Account reset is not shown as functional until a supported PAPER accounting endpoint exists; LIVE reset is not implied.
- [ ] Account rename/edit is enabled only after a real backend endpoint is confirmed.
- [ ] Strategy conversations persist and reload by user + strategy, or the missing backend API is explicitly surfaced.
- [ ] Previous assistant/user messages, tool outputs, generated methods/code, diffs and validation results remain visible and attributable.
- [ ] Unsaved code survives switching between editor and conversation history.
- [ ] No fabricated data, fake success, or secret leakage.

## 7. Backend issues requiring separate closure
1. Fix historical double indicator advancement and prove one indicator update per candle.
2. Make the plotting-only trust boundary real; binding `onPlot` to the full Strategy instance currently risks access through `this`.
3. Reconcile `onPlot` contract registry, runtime introspection, docs anchors and checked-in generated manifest; contract-conformance currently fails.
4. Finalize a canonical plot metadata schema and snapshot/delta/reconnect contract.
5. Add/verify pane and histogram rendering against that contract.
6. Define an accounting-owned PAPER reset API with audit semantics if reset is approved.
7. Define a durable, authenticated strategy conversation/history API if prior chats must survive reloads and devices.

**Do not report this frontend handoff as backend acceptance.** Frontend can implement confirmed UI contracts while the backend issues above remain tracked and explicitly blocked.
