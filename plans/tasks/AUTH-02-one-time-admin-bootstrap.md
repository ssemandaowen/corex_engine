# AUTH-02 — One-time atomic first-admin bootstrap

**Status:** IN VERIFICATION — atomic repository operation and route guard implemented; mocked regression tests pass.  
**Started:** 2026-12-20  
**Finding:** CX-AUD-21

## Confirmed defect

The public `POST /api/auth/bootstrap` route validated only the static `x-admin-key` against `ADMIN_SECRET`, then called the general `createUser()` path with role `admin`. It did not check whether an administrator already existed. Repeated requests with the same key could create additional administrators.

## Implementation

- Bootstrap key comparison now uses equal-length, constant-time byte comparison.
- The route requires a 12-character minimum administrator password.
- The route calls a dedicated `PgStore.createFirstAdmin()` operation rather than the general-purpose user-creation method.
- `createFirstAdmin()` obtains a PostgreSQL transaction-scoped advisory lock before checking for an existing administrator.
- The admin existence check and user/quota inserts happen in one DB transaction. Competing first-admin requests serialize; only the first can create an administrator.
- A later bootstrap attempt receives a generic 409 `BOOTSTRAP_CLOSED`; repository details are not exposed.
- Invalid bootstrap key returns 401. DB/repository failure returns generic 503.
- The real endpoint was not invoked; no admin account was created or modified.

## Verification

- Route tests cover successful first-admin delegation, wrong key, short password and second-bootstrap denial.
- Repository tests cover advisory-lock ordering, atomic user/quota creation, existing-admin rejection before insert and duplicate email handling.
- Combined focused auth regression: 6 suites / 30 tests PASS (AUTH-01 session guard/controller plus WebSocket ticket/upgrade tests and PgStore first-admin repository tests).

## Remaining

- AUTH-03 must enforce high-entropy independent JWT and admin secrets and remove the ADMIN_SECRET/public fallback from JWT signing.
- CX-AUD-22 default admin seeding in `db/migrate.js` still uses a predictable fallback password and must be fixed together with migration-runner safety (CX-AUD-17).
- CX-AUD-23 legacy user migration still assigns a shared fallback password; design a secure per-user forced-reset/invitation flow before any legacy import.
- Verify with disposable PostgreSQL integration and concurrency tests before deployment activation.
- Do not run bootstrap against a real environment, seed an admin, apply migrations, rotate secrets, restart the server or enable LIVE during this workstream.
