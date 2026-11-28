# Provider evidence workflow

This directory is the human-reviewed evidence ledger for provider capability declarations.

- `_TEMPLATE.md` is the required record structure.
- Every provider has exactly one current record: `<providerId>.md`.
- Every capability declaration references its record and has its own evidence state.
- A declaration state must never exceed the highest state in that capability's Verdict row.
- Evidence states advance sequentially only: unknown → documented → observed → conformance-tested.
- Profile/schema validity is not provider evidence.
- Never commit raw responses. Redact first, review the diff, then store under `test/fixtures/<providerId>/`.
- Fixture metadata must include observation UTC time, plan/account type, request shape with secrets removed, and redaction method.
- Do not promote to observed without a real provider response.
- Do not promote to conformance-tested without an automated test that loads the fixture or makes a controlled live call against the actual adapter.

## Current records

| Provider | Record | Current evidence ceiling |
|---|---|---|
| Twelve Data | `twelvedata.md` | documented |
| OANDA v20 data | `oanda.md` | documented |
| Yahoo Finance | `yahoo.md` | documented (weak, unofficial client source) |
| File | `file.md` | unknown pending fixture-backed adapter review |
| MetaApi | `metaapi.md` | documented |

The evidence records are deliberately conservative. No real credentials or provider sessions were used for this research. Do not treat these records as proof of live connectivity or as authorization to enable a capability in production.

## Adding another provider

1. Copy `_TEMPLATE.md` to `<providerId>.md`.
2. Research official docs and record exact claims, source type and read date.
3. Record all dimensions, using `unknown` wherever the docs do not answer.
4. Review side-effect risk separately from data capabilities.
5. Capture real redacted fixtures before marking anything observed.
6. Add adapter tests that replay fixtures before promoting to conformance-tested.
7. Update the provider declaration only after the evidence record supports it.
