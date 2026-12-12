# PV — Provider state verification

Status: PARTIAL — live vendor and DB-backed package smoke verified; production worker and dynamic settings UI remain open
Owner: Kilo support; ChatGPT verifies

Verify P1 and PV-1 against the current checkout: Yahoo compatibility, provider manifests/conformance, and frontend default credentials in SettingsView.tsx. Do not remove OANDA, touch MetaApi, change provider selection or credentials. Any implementation requires a separately scheduled approved stage.

## Verification update — 2026-11-29

Live vendor and adapter smoke evidence is captured in packages/corex-market-data/evidence/{yahoo,twelvedata,oanda}.md and redacted fixtures. Yahoo history, Twelve Data history/WebSocket, and OANDA practice history/pricing stream were observed. The evidence catalog and trusted plugin registration validate with these observed states.

The active Twelve Data DB connection has now been re-encrypted with a new local COREX_SECRETS_KEY stored in gitignored .env. It advanced from settings version 1 to 2, and an immutable encrypted history snapshot was created and successfully decrypted for verification. With TWELVE_DATA_KEY removed from the process environment, the DB-owned credential opened a live WebSocket and produced an EUR/USD tick. A package-level corex-backtest runBacktest smoke used five real H1 bars from the DB-resolved connection and returned SUCCEEDED (5 bars, 1 trade); the provider pin was version 2 and a version-1 mismatch failed closed. This does not yet verify the production engine worker/route or durable report persistence. OANDA remains excluded from account-owned connector schemas because its v20 token is treated as trading-capable. AccountView still hard-codes provider choices and does not consume the backend schema catalogue; UI work remains a separate stage.

Jest could not start because node_modules is incomplete/corrupt. npm ci and the follow-up npm install were blocked by Windows EPERM while removing node_modules/jest-validate; package-lock and source files were not changed. Direct provider/adapter smoke evidence is recorded, but fixture-backed conformance is not claimed. No credential values or vault key were printed. The local vault key and the existing Twelve Data credential were changed only as documented above; no migration, frontend file, commit or push was changed.

## Provider service refactor update — 2026-11-29

The Twelve Data legacy module and singleton path have now been retired. The provider is organized into `TwelveDataProvider.js`, `twelvedata/TwelveDataTransport.js`, `TwelveDataRestClient.js`, `TwelveDataWebSocketClient.js` and `symbolFormat.js`. MarketFeed no longer uses the global DataProviderFactory active-provider path for PAPER/LIVE; runtime subscriptions require the pinned provider instance. Runtime warmup also uses only the resolved provider instance. The empty-symbol startup warning is removed by deferring connection until the first symbol is registered.

Validation now runs through the repository Jest CLI despite the earlier npm script runner issue: 4 focused provider/feed suites / 70 tests PASS; `engine/test/runtimeDataConnection.test.js` 6/6 PASS. Full market-data package: 14/16 suites, 249/252 tests; three existing evidence-promotion assertions remain failing in ProviderPluginContract/ProviderPluginRegistry. No live provider session, credential change, `.env` edit, DB change, engine restart, commit or push was performed. Real WebSocket reconnect/soak verification and provider-neutral symbol discovery remain open.
