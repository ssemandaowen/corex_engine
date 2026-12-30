# SX-01 — Socket_X session-aware identity and revocation

**Status:** IN VERIFICATION — canonical session-aware resolver implemented; focused engine/gateway regressions pass.  
**Started:** 2026-12-20  
**Findings:** CX-AUD-30 and CX-AUD-31

## Confirmed defects

- CoreX signin/registration JWTs contain sub, not userId; the default Socket_X execution service resolver called verifyToken() and only accepted payload.userId, so ordinary CoreX tokens were rejected.
- engine/core/engine.js::_wireSocketX() installed a second static verifier that also expected payload.userId.
- Both paths used signature/expiry-only verifyToken(), bypassing persisted corex_sessions revocation and current user status checks.

## Implementation

- Added engine/services/socketXAuth.js with one canonical createSocketXPrincipalResolver() and compatibility createSocketXAuthVerifier().
- The resolver calls authGuard.validateTokenForWs(), which verifies JWT signature/expiry, requires the persisted session, checks revocation and active user status, and refreshes role/email from the database.
- The resolver maps CoreX sub (or compatible userId/id claims) to Socket_X userId without forwarding or persisting the bearer token.
- socketXExecutionService now uses the canonical resolver by default.
- engine/core/engine.js::_wireSocketX() now injects the session-aware compatibility verifier.
- The gateway handshake awaits asynchronous injected verifiers, while retaining synchronous verifier compatibility to avoid changing existing handshake timing.

## Verification

- Root focused tests: **6 suites / 32 tests PASS** (socketXSessionAuth, transport mount, server lifecycle, identity resolver, transport identity and execution convergence).
- Gateway focused tests: **3 suites / 87 tests PASS** (socketx.authVerifier, socketx, account_socketx), including async verifier handshake coverage.
- Combined: **9 suites / 119 tests PASS**.
- Existing authGuard session tests independently prove missing/revoked/inactive sessions and session-store outages fail closed.
- No live Socket_X connection, command, broker method or order was invoked.

## Remaining

- Real PostgreSQL-backed Socket_X handshake test with a real CoreX-issued JWT/session row remains pending.
- The gateway _defaultVerifyToken() remains a test-only fallback when Jest runs without an injected verifier; production rejects missing verifier, and the engine now injects the session-aware verifier.
- Keep LIVE denied. Do not treat PAPER/LIVE command readiness as deployment approval.
