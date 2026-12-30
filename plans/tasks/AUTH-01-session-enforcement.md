# AUTH-01 — Session enforcement and token lifecycle hardening

**Status:** IN VERIFICATION — implementation and mocked route/guard tests pass; disposable-database integration remains pending.  
**Started:** 2026-12-20  
**Scope:** CX-AUD-20, CX-AUD-22, CX-AUD-24 and CX-AUD-25 session/revocation portions.

## Objective

A valid JWT signature is not sufficient for an authenticated CoreX request when a database-backed session exists. Every production-authenticated request must prove that its session is present, unrevoked and owned by an active user. Token issuance must not succeed when the session record cannot be durably created. Sign-out must not report success when revocation failed.

## Implementation started

- authGuard.verifyJwtWithSession now fails closed if the configured session store cannot be queried.
- When the session store is configured, tokens must contain a sessionId and the session must join to the owning user, remain unrevoked and have active status.
- Current role and email are refreshed from the database instead of trusting stale JWT claims.
- Token-only authentication is limited to non-production development sessions that were deliberately issued without a sessionId because no DB is configured.
- Registration/sign-in now create the session row with RETURNING and require a returned session ID before issuing a token. Production without a configured session store fails.
- /api/auth/me now uses the same session-validation path and rejects inactive users.
- Sign-out returns 503 if the production session store is unavailable or revocation fails; invalid/expired tokens remain idempotent.

## Hard invariants

- Production must never issue a token without a durable session row.
- If a session row exists or a token carries a sessionId, inability to check the session is an authentication failure, not a token-only fallback.
- Session validation is bound to both sessionId and userId.
- Current user status and role come from the database session check.
- Sign-out may return success for an invalid/expired token, but not when a valid session's revocation write failed.
- No secrets, tokens or password values are printed in logs or test output.

## Remaining auth work

1. Make admin bootstrap atomic and one-time; reject bootstrap after an administrator already exists.
2. Enforce strong, distinct production JWT and admin bootstrap secrets; remove the ADMIN_SECRET-as-JWT-signing fallback.
3. Fix the legacy user migration's shared default password and forced-reset path after the migration runner is made safe (CX-AUD-17 blocks new migrations).
4. Review process-local auth rate limits and add account-level/distributed protection if the supported deployment topology requires it.
5. Run focused integration tests against a disposable test database before deployment activation or marking this workstream complete.

## Verification policy

- Use mocked DB tests for deterministic fail-closed and token-lifecycle behavior first.
- Use a disposable test database only after verifying the test database URL and that no production/local user data can be touched.
- Do not run migrations, mutate real sessions/users, rotate local secrets, restart the server or enable LIVE as part of this workstream.
- Preserve all existing dirty work and use focused tests only.
