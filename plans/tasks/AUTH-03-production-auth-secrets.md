# AUTH-03 — Production authentication secret policy

**Status:** IN VERIFICATION — JWT fallback removed; production policy has direct tests; focused auth/package/gateway regressions pass. Deployment activation remains pending.  
**Started:** 2026-12-20  
**Finding:** CX-AUD-20

## Scope

- Require a dedicated JWT signing secret; never fall back to ADMIN_SECRET or a public literal.
- Require separate ADMIN_SECRET for first-admin bootstrap in production.
- Require AUTH_KEY_PEPPER as a separate production credential.
- Reject missing, short, low-diversity or reused production secrets before application bootstrap.
- Verify JWT header algorithm/type and compare signatures using constant-time comparison.
- Preserve the intentional 30-day default JWT TTL. Package instructions explicitly prohibit reducing it without Owen's approval.

## Implementation

- AuthService resolves the default signing key from JWT_SECRET at call time. Missing JWT_SECRET throws JWT_SECRET_MISSING.
- ADMIN_SECRET is no longer used for JWT signing or verification.
- AuthService exports validateProductionSecrets(), which checks a minimum of 32 UTF-8 bytes, at least 12 distinct characters, no leading/trailing whitespace, and pairwise distinct JWT_SECRET / ADMIN_SECRET / AUTH_KEY_PEPPER values.
- `config/production.js` now owns the pure production-secret policy and is called by index.js before DB migration/bootstrap. It requires JWT_SECRET, ADMIN_SECRET, COREX_SECRETS_KEY and AUTH_KEY_PEPPER, then applies the distinct-secret policy to the three authentication secrets.
- verifyToken rejects non-HS256 / non-JWT headers and compares signature bytes with crypto.timingSafeEqual.
- Gateway tests that generate tokens now provide explicit test secrets; tests exercising the default verifier set a test-only JWT_SECRET and restore the prior process value.
- Documentation no longer claims ADMIN_SECRET is a JWT fallback.

## Verification

- corex-auth focused tests: AuthService + SecretsVault, 2 suites / 35 tests PASS after the final whitespace-policy tightening.
- CoreX startup policy tests: `engine/test/productionConfig.test.js`, 1 suite / 6 tests PASS (development bypass, missing required values, valid distinct secrets, weak/reused values, and missing ADMIN_SECRET).
- corex-gateway compatibility tests: SocketX auth verifier, SocketX protocol and account/Socket_X, 3 suites / 86 tests PASS.
- Total: 6 suites / 127 tests PASS. Syntax checks passed for AuthService.js, config/production.js, index.js, authController.js and pgStore.js. Touched-file `git diff --check` PASS.
- Do not print, read, rotate or modify the local .env values during this task.

## Non-goals / remaining

- Do not change the 30-day JWT TTL.
- Do not rotate current local or production secrets without Owen's explicit approval and a coordinated session/token rollover plan.
- VAULT-01 now resolves the SecretsVault plaintext fallback and strict key-format/startup validation (CX-AUD-32); existing database plaintext rows and deployment key provisioning remain separate operational work.
- This does not resolve migration-seeded default admin password (CX-AUD-22), legacy shared migration passwords (CX-AUD-23), auth rate limits (CX-AUD-26), or Socket_X session revocation (CX-AUD-30/31).
- Do not enable LIVE or restart the engine as part of verification.

## Acceptance

- No JWT signing/verification path falls back to ADMIN_SECRET or a known literal.
- Production refuses missing, weak or reused JWT_SECRET, ADMIN_SECRET or AUTH_KEY_PEPPER.
- Unit tests prove missing default JWT_SECRET is rejected even if ADMIN_SECRET exists.
- Unit tests prove valid distinct secrets pass and weak/reused values fail.
- Gateway default-verifier tests continue to pass using explicit test-only configuration.
- Touched-file diff check passes; deployment activation remains separate.
