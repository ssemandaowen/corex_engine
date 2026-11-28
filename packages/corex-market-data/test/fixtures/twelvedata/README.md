# twelvedata provider fixtures

No real provider payloads are currently approved or stored in this directory.

Before adding a fixture:
1. Capture a real response/session from the named provider.
2. Record observation UTC timestamp, plan/account type, exact request shape and claim ID in `packages/corex-market-data/evidence/twelvedata.md`.
3. Remove API keys, tokens, account identifiers, personal data, authorization headers and secret-bearing URLs.
4. Record the exact redaction method and verify the redacted sample still preserves the fields needed for conformance.
5. Add a fixture-replay test against the actual provider adapter.
6. Never fabricate a sample and label it observed.

Synthetic fixtures may be used for parser unit tests, but must be clearly labeled synthetic and cannot promote evidence beyond documented.
