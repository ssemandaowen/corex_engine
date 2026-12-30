# Account Management Workspace and Settings Schema

Status: implementation contract / agent handoff
Date: 2026-12-14

## Product boundary

The Trading Accounts workspace is account-scoped. Every read, mutation, connection, financial operation, and risk profile must resolve against the explicitly selected `accountId` and verify ownership server-side.

The global Settings page is user-scoped. It contains personal workspace preferences and defaults only. It must not act as the storage location for a particular PAPER or LIVE account's balances, risk profile, provider credentials, or broker configuration.

Do not edit `front_end_next/` as the authoritative frontend. The active frontend is maintained in Google AI Studio. This document is the backend contract and UI handoff for that project.

## Required Trading Accounts workspace

Keep the account identity selector visible while moving between account sections. Use the selected account as the single context for all sections.

Recommended sections inside the account workspace:

1. Overview
   - Account identity, type, status, default marker.
   - Ledger-derived balance, equity, available margin, used margin, valuation freshness, positions.
   - Connection readiness and effective risk-profile summary.
2. Funds
   - Ledger-derived cash by currency and journal history.
   - Manual PAPER deposit and withdrawal actions are journal-backed and idempotent; they record ledger movements only and do not move money through an external payment provider.
   - Transfers, cross-currency movements, adjustments, and LIVE funds operations remain unavailable until their accounting commands and controls exist.
   - Never let the client directly overwrite balance, equity, margin, or ledger totals.
3. Risk Controls
   - Show configured values, effective values, enforcement state, and the source of each value.
   - A control is editable only after the backend risk gate consumes and enforces it.
   - Show blocked decisions and reasons with timestamps and runtime/account identifiers.
4. Account Configuration
   - Editable account label and supported account-level defaults.
   - Creation-only and broker-owned values are visibly read-only after creation.
   - Unsupported capabilities are shown as unavailable, not as editable controls.
5. Connections
   - Data and execution connections owned by this account.
   - Provider axis, capability list, configuration version, credential-presence indicator, validation result, health state, and last check.
   - Keep credentials write-only. Display masked presence only; allow replace/rotate, never reveal stored plaintext.
   - Distinguish discovered, installable, configured, validated, connected, degraded, revoked, and unsupported.
6. Diagnostics
   - Account ID, account type, settings schema/version, last update time, validation status.
   - Effective configuration with source/provenance for each value (account setting, provider default, engine default, runtime override).
   - Runtime pins (data connection ID/version and execution provider identity), last risk decision, accounting reconciliation state, and relevant errors.
   - Redact secrets and sensitive tokens in all diagnostics.

The existing standalone Data & Connectors navigation may remain as a shortcut, but it must open the selected account's Connections section. Do not maintain two separate connector-management implementations.

## Settings schema contract

Settings must be schema-driven, not a free-form JSON editor. Each setting descriptor must define:

- `key`: stable machine identifier.
- `scope`: `user`, `account`, `connection`, or `runtime`.
- `section` and `group`: UI grouping.
- `label` and `description`: clear operator-facing meaning.
- `type`: string, number, integer, boolean, enum, duration, currency, or structured object.
- `default`: explicit default where one exists; never silently invent one.
- `required` and `nullable`.
- `unit`, `min`, `max`, `step`, and `options` where relevant.
- `sensitive`: whether the value must be redacted.
- `mutability`: editable, read-only, derived, or creation-only.
- `authority`: authoritative backend service/table.
- `applyPolicy`: immediate, next-order, next-runtime, or creation-only.
- `validation`: server-side validation rule identifier and user-safe error message.
- `schemaVersion` and `settingsVersion` for compatibility and optimistic concurrency.

The API should return the schema and current values separately, plus effective values and provenance. Save requests must include the expected settings version; stale writes must return a conflict instead of silently overwriting another update.

A raw JSON/debug view may be available as a read-only developer tool. It must not replace typed controls or permit arbitrary unknown keys.

## Ownership and authority rules

| Data | Source of truth | UI behavior |
|---|---|---|
| Account identity, label, type, status, default | Trading account repository | Edit only supported fields; type/status restrictions enforced by API |
| Balance, equity, cash, positions, margin, journal | CoreX Accounting | Read-only projections; changes only through journaled accounting commands |
| Account risk profile | Account-scoped settings store plus universal risk gate | Editable only when the gate enforces the saved version |
| Provider credentials and connector configuration | Connections service and immutable settings revisions | Write-only secrets; versioned config; no secret retrieval |
| Runtime data/execution provider selection | Runtime pin records | Explicit selection at launch; pinned version visible in diagnostics |
| User preferences and new-run defaults | User engine settings | User-wide, never silently applied over an existing account or runtime |
| Runtime state and risk decisions | Runtime registry / risk pipeline | Read-only diagnostics |

## Current implementation facts and gaps

- CoreX Accounting now supports account-scoped manual PAPER deposits and withdrawals through journaled cash movements. These are ledger records only; they do not initiate bank, mobile-money, or payment-provider transfers. They require an idempotency key and the account functional currency. A withdrawal checks the specific functional account-cash ledger it credits and also requires post-withdrawal equity to remain at or above used margin. It must not compare against aggregate book cash when multiple cash ledgers exist. LIVE cash operations and cross-currency transfers remain unavailable.
- Account connections remain exposed in the separate Data & Connectors section. The account workspace should expose the same account-owned connections through a single Connections section.
- `user_engine_settings` remains user-wide. It stores max concurrent strategies, default PAPER balance, default timeframe/mode, two legacy nullable risk percentages, and a flexible notifications JSON object. Those legacy risk percentages are not authoritative account risk settings.
- The global Settings page still exposes notifications as raw JSON. The user-settings service now exposes a versioned schema at `GET /api/settings/engine/schema`, validates supported fields, and explicitly marks legacy opaque notifications as not yet typed.
- User-wide settings are explicitly classified as `PERSISTED_ONLY` where no current runtime consumer exists. The legacy user-wide risk percentages are read-only/deprecated and accepted from older clients only for compatibility; they are not written or enforced.
- New account risk settings are stored in `trading_account_settings` (migration 041), with schema version, optimistic settings version, and a typed `maxDrawdownPct` field.
- Account settings API: `GET /api/accounts/:accountId/settings` returns schema, saved values, effective value, provenance, and version. `PATCH /api/accounts/:accountId/settings` accepts `{ expectedSettingsVersion, settings: { maxDrawdownPct } }`. Stale writes return 409.
- Funds API: `GET /api/accounts/:accountId/funds/movements?limit=50` returns journal-backed deposit/withdrawal history. `POST /api/accounts/:accountId/funds/deposit` and `POST /api/accounts/:accountId/funds/withdrawal` accept `{ amount, currency, reason, reference?, idempotencyKey }`. These are journal-only manual PAPER ledger movements; no external funds are moved.
- Account diagnostics API: `GET /api/accounts/:accountId/diagnostics` returns the selected account identity, current settings/version/provenance, public connection summaries, in-memory runtime pins, and accounting snapshot availability. It deliberately whitelists connection/risk pin fields so provider credentials and config secrets are not serialized.
- Account risk changes apply to the next runtime. PAPER start reads the selected account's server-authoritative equity and uses it as that runtime's initial risk allocation; it refuses to start if a positive equity baseline is unavailable. The runtime registry and `strategy_runtimes` persist that baseline together with the pinned risk schema version, settings version, and threshold. Restore reuses the persisted allocation and risk snapshot rather than resetting the baseline or silently switching an existing runtime to newly edited settings.
- `SignalProcessingEngine` now consumes the runtime-pinned account drawdown threshold and blocks new entries at that limit. Exits remain permitted after a drawdown breach. If equity or initial allocation is unavailable, new entries fail closed.
- Daily-loss and max-position-percentage controls are intentionally not exposed yet: the inspected universal risk path does not calculate/enforce them.
- The account accounting endpoint remains a server-derived snapshot. `balance` is net cash across the book's cash ledgers and may be negative while marked inventory supports positive equity. Equity includes fresh marked inventory; used margin is marked inventory divided by leverage; available margin is equity less used margin. Do not introduce client-side balance editing or call net balance the withdrawable amount.
- A user-supplied live snapshot was consistent: net cash -42,244.616765 USD + marked inventory 140,596.68 USD = equity 98,352.063235 USD; used margin 1,405.9668 USD; available margin 96,946.096435 USD at 100:1 leverage. `totalUnrealized` may still be unavailable when open lot/cost-basis data is absent; do not derive it from market value.
- Strategy plots must be drawn on the main Analysis chart (overlay or chart-owned pane), not in the Inspector. The Inspector is for strategy/runtime details, values, diagnostics, and plot controls/metadata, not rendering the plot itself.
- LIVE execution remains disabled in the inspected account-creation UI. Do not expose controls that imply LIVE execution is available.
- Provider credentials are encrypted and intentionally not returned in full. This is correct behavior.
- Migrations 040 and 041 are authored and were confirmed applied in the running engine startup log at 2026-12-14 12:31:25. Live account reads are now succeeding through the owner-provided ngrok tunnel.

## Permanent connection deletion contract

The user approved permanent deletion.

- DELETE must permanently remove the connection row and every encrypted settings revision.
- A connection with any runtime not in STOPPED state must return HTTP 409 with `CONNECTION_HAS_DEPENDENT_RUNTIMES` and the dependent runtime IDs. Do not stop runtimes automatically.
- Stopped runtime pins are detached atomically and changed to `UNRESOLVED`; a non-secret audit row preserves the former connection ID, provider type, runtime ID, settings version, state, and deletion timestamp.
- Credential values and historical encrypted credential revisions are deleted. The audit table must never contain credentials or config secrets.
- The delete operation is transactional and account-scoped. Unknown or foreign-account connection IDs return 404.
- The UI must say Delete, not Revoke or Archive, and must clearly warn that credentials and settings history will be permanently erased.
- Do not apply migrations to the running database as part of development verification without explicit authorization.

## Acceptance criteria

1. Selecting a PAPER or LIVE account scopes every section and every mutation to that account.
2. Funds, risk, account configuration, connections, and diagnostics are reachable from the account workspace without navigating to unrelated global settings.
3. Global Settings contains only user-wide preferences and typed controls; no generic editable JSON blob.
4. Every visible editable setting has a backend schema, validation, persistence owner, apply policy, and tests.
5. A setting cannot be presented as effective unless the runtime/risk/accounting authority actually consumes it.
6. Risk blocks display the exact rule, effective threshold, account, runtime, and timestamp; secrets are always redacted.
7. Accounting values remain server-authoritative and can only be changed through journaled commands.
8. Connection deletion follows the permanent deletion contract above.
9. No LIVE trading is enabled by this workspace or by a settings edit.
10. UI loading, stale, unavailable, validation-failed, and backend-error states are explicit; do not substitute zero for unavailable accounting values.

## Implementation progress

- [x] Permanent connection deletion service and account-scoped DELETE route.
- [x] Deletion blocks non-stopped runtime dependencies; stopped pins are detached with a non-secret audit record.
- [x] Account-scoped versioned drawdown setting, schema descriptor, GET/PATCH API, ownership checks, and optimistic concurrency.
- [x] Runtime boot snapshots account risk settings; PAPER launch captures the selected account's current equity as its initial risk allocation; runtime persistence and restore preserve both the baseline and pinned threshold/version.
- [x] Universal risk gate enforces the pinned threshold for new entries and permits exits after a breach.
- [x] Socket_X execution passes runtime/account identity into the same risk gate so account settings apply to that path too.
- [x] User-wide settings expose a versioned schema endpoint and validate known fields; deprecated risk values are no longer writable.
- [x] Account diagnostics endpoint exposes effective settings, runtime pins, public connection summaries, and accounting availability with secret-field whitelisting.
- [x] Journal-backed manual PAPER deposits and withdrawals plus movement history, with idempotency, cash checks, margin checks, and explicit no-external-payment semantics.
- [x] Migrations 040 and 041 confirmed applied by the running engine startup log (2026-12-14 12:31:25).
- [ ] Finish Google AI Studio UI integration; the local frontend remains untouched.
- [ ] Add durable risk-decision history and reconciliation evidence to account diagnostics.
- [ ] Replace the global user Settings raw JSON editor with typed notification preferences in Google AI Studio.

## Remaining implementation order

1. Restart the running engine in an approved window so it loads the patched cash-journal and CORS code; then run authenticated smoke tests. The migration log already confirms 040 and 041 were applied.
2. Add tests for migration constraints and a database-backed account settings/runtime pin round trip.
3. Add durable risk-decision and reconciliation history to the diagnostics API.
4. Finish the Google AI Studio account workspace UI using the backend contracts above; keep the local frontend untouched.
5. Replace the global user Settings raw JSON editor with typed notification preferences and hide settings marked `PERSISTED_ONLY` or `DEPRECATED_NOT_ENFORCED`.
6. Verify with focused unit/contract tests and browser-visible UI checks. Do not run a production build during development.

## Handoff and verification update — 2026-12-14

- Google AI Studio implementation handoff: `plans/GOOGLE-AI-STUDIO-ACCOUNT-MANAGEMENT-HANDOFF.txt`.
- Frontend tracker entry: `plans/FRONTEND-VERIFICATION.txt`.
- Focused backend verification rerun after the deposit and withdrawal guard fixes: 9 Jest suites passed, 87 tests passed. Coverage includes cash movements, settings controller, runtime desired-state persistence, risk enforcement, account settings service, user engine settings service, cash movement history, connector deletion, and migration definitions.
- Fixed runtime desired-state upserts so `risk_initial_allocation` is updated alongside the pinned risk settings for both PINNED and LEGACY persistence branches.
- Fixed cash-journal line IDs: both DEPOSIT/WITHDRAWAL journal lines now receive deterministic journalLineId values. Added a test asserting those IDs.
- Fixed the duplicate same-currency cash-account selection so account funding uses the functional account cash ledger rather than an instrument settlement cash ledger.
- Added exact CORS allowlist parsing to engine/server.js. The configured origin list must include http://localhost:5173 and the current Google AI Studio origin; see the dedicated handoff for the exact values.
- The owner-provided current API origin is https://sanitary-deduct-jab.ngrok-free.dev; this free tunnel hostname is temporary.
- Engine startup logs confirm migrations 040 and 041 were applied at 2026-12-14 12:31:25.
- A rollback-only DB probe after the deposit fix completed the journal insertion path and rolled back explicitly. No funds were posted by the diagnostic. The engine has not been restarted since this code fix, so the patched live POST remains unverified.
- The user-supplied live snapshot shows net Balance -42,244.616765 USD, Equity 98,352.063235 USD, Used Margin 1,405.9668 USD and Available Margin 96,946.096435 USD. These reconcile as net cash plus marked inventory; `totalUnrealized` remains unavailable when open-lot/cost-basis data is missing.
- The earlier withdrawal rejection incorrectly compared net book cash with the withdrawal amount. It now checks the functional account-cash ledger being debited plus the post-withdrawal margin floor. The regression suite permits a $100 withdrawal under the supplied snapshot but blocks one that would breach available margin.
- Strategy plots must render on the main Analysis chart surface, not in Inspector. Inspector may show plot metadata/values and controls, not the plot itself.
- Google AI Studio implementation and visual verification remain NOT STARTED / NOT VERIFIED in this session. No front_end_next changes are part of this handoff. No commit or push was made.
