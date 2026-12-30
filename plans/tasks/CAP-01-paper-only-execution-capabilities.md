# CAP-01 — Consistent PAPER-only execution capability discovery

**Status:** IN VERIFICATION — all capability/configuration routes now agree; focused route tests pass.  
**Started:** 2026-12-20  
**Finding:** CX-AUD-19

## Confirmed mismatch

- /api/system/account/modes advertised PAPER and LIVE unconditionally.
- /api/system/run/settings defaulted to PAPER but advertised both modes and could return persisted LIVE configuration.
- PATCH /api/system/account/mode accepted LIVE as a UI preference.
- PATCH /api/system/run/settings accepted LIVE modes/defaultMode.
- /api/run/config defaulted allowedModes to PAPER + LIVE and returned persisted values.
- System account settings/reset and legacy settings-controller reset exposed mode-based operations even though ExecutionAuthority and strategy start already reject LIVE.

## Implementation

- Added engine/services/executionModeCapabilities.js as the shared source of truth: PAPER available, LIVE disabled with reasonCode LIVE_EXECUTION_DISABLED, default PAPER.
- GET /api/system/account/modes returns active=paper, available=[paper], disabled=[live].
- GET /api/system/run/settings and GET /api/run/config return modes=[PAPER], defaultMode=PAPER, disabledModes=[LIVE].
- PATCH /api/system/account/mode rejects LIVE with 409 before persistence.
- PATCH /api/system/run/settings rejects LIVE in modes, defaultMode and legacy allowedModes; it forces PAPER/PAPER and strips stale allowedModes when settings are saved.
- System account LIVE settings/reset and legacy settings-controller LIVE reset return 409.
- Updated Google AI Studio account-management handoff with the exact capability/error contract.

## Verification

- engine/test/executionModeCapabilities.test.js
- engine/test/systemControllerSettings.test.js
- engine/test/executionControllerConfig.test.js
- engine/test/settingsController.test.js
- **4 suites / 50 tests PASS**.
- Tests cover stale persisted LIVE values, mode selection rejection, config discovery, settings writes, legacy allowedModes cleanup and reset/settings guards.
- No engine restart, migration, database mutation, LIVE connection or order was performed.

## Remaining

- Google AI Studio UI must show PAPER as the only available mode. If LIVE is shown, it must be disabled and explain LIVE_EXECUTION_DISABLED; never send a LIVE start request.
- These changes are in the working tree only. Verify deployed backend version before expecting the frontend to receive the new payload.
