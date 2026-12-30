# VAULT-01 — SecretsVault key validation and fail-closed encryption

**Status:** IN VERIFICATION — plaintext fallback removed; strict key validation and startup checks implemented; focused tests pass.  
**Started:** 2026-12-20  
**Finding:** CX-AUD-32

## Confirmed defect

- `index.js::assertProductionConfig()` previously checked only that `COREX_SECRETS_KEY` was non-empty.
- `SecretsVault.encryptString()` returned the original plaintext if the key was missing or malformed, allowing connector/API secrets to be persisted unencrypted.
- The key decoder accepted Node's lenient base64 decoding without verifying canonical input.
- Production startup did not call `SecretsVault.validateKeyConfig()`.

## Implementation

- `encryptString()` now throws `SECRETS_ENCRYPTION_KEY_UNAVAILABLE` when no valid current key is loaded; it never returns non-empty plaintext as a fallback.
- `encryptObjectSecrets()` and `rotateObjectSecrets()` inherit the fail-closed behavior from `encryptString()`.
- Hex keys require exactly 64 hex characters; base64 keys require canonical 44-character encoding of exactly 32 bytes. Prefixes `hex:` and `base64:` remain supported.
- `validateKeyConfig()` validates the current key and any configured previous rotation key, supports explicit key inputs for pure config validation, synchronizes the validated keys into the runtime cache, and never prints key material.
- `config/production.js` now calls `validateKeyConfig({ requireKey: true, warn: false })` with the supplied production environment before DB migration/bootstrap.
- Empty strings remain no-op values; already-encrypted values are idempotent only after successful decryption with the current/previous key, so a fake `enc:v1:` prefix cannot bypass encryption. Decryption of legacy plaintext values remains supported for backward compatibility.

## Verification

- `packages/corex-auth/test/AuthService.test.js` + `SecretsVault.test.js`: **2 suites / 35 tests PASS**.
- `engine/test/productionConfig.test.js`: **1 suite / 6 tests PASS**, including malformed non-empty encryption key rejection.
- Total: **3 suites / 41 tests PASS**, including a regression proving startup validation refreshes a previously stale SecretsVault key cache.
- No secrets were read, printed, rotated or changed. No database or engine was started.

## Remaining / decisions

- Existing plaintext secrets already stored in databases are not automatically re-encrypted by this change. Inventory and rotate them only through an approved migration/maintenance process.
- The legacy `COREX_MASTER_KEY` alias remains accepted for non-production compatibility and is deprecated. Search found no other application consumer; no evidence was gathered from local environment values. Keep until an explicit key migration/retirement plan is approved.
- Production deployment must provision a canonical `COREX_SECRETS_KEY` and, if rotating, a valid `COREX_SECRETS_KEY_OLD`; no values are changed by this task.
- This does not prove that all secret persistence paths are covered by encryption; connector settings/account ownership flows require separate integration review.

## Acceptance

- No non-empty secret is returned unchanged by encryption when a key is missing or malformed.
- Invalid current or previous key formats fail validation before production bootstrap.
- Valid hex and canonical base64 keys encrypt/decrypt successfully.
- No key material is logged or included in errors.
- Real secret rotation and production startup remain separate deployment steps.
