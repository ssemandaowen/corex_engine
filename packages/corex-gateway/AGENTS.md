# AGENTS.md — corex-gateway

Package: `corex-gateway` — Socket_X protocol, account model, connection lifecycle, auth/risk injection points.

## Conventions
- Node.js >= 18. CommonJS modules (`require`/`module.exports`).
- Tests: `npm test` runs `jest --passWithNoTests --testTimeout=20000`. All specs in `test/**/*.test.js`.
- Path aliases via `moduleNameMapper` in `package.json` jest config: `@events`, `@utils`, `@config`, `@core`, `@gateway`, `corex-broker-contract`.
- One commit per component change (protocol, account, test). Run tests after each commit.

## Architecture

### Socket_X Protocol Layer
Socket_X is the external client protocol boundary. It sits **above** BrokerContract in the stack:

```
External clients (AI agents, bots, apps)
        ↓ commands ↑ signals/fills
    Socket_X protocol server (validation and identity)
        ↓ validated commands
    RiskGateway (thin protocol adapter)
        ↓ account/runtime-scoped submission
    ExecutionAuthority (server-owned risk and order entry)
        ↓ RuntimeRegistry broker
    BrokerContract (adapter interface) — owned by corex-broker-contract
        ↓
    Paper adapter | Live adapter
```

- Solid arrows = inbound command path (client → Socket_X → RiskGateway → ExecutionAuthority → RuntimeRegistry broker).
- Dashed arrows = outbound event path (broker/risk result → Socket_X → client), running in parallel alongside the command path.
- Socket_X owns protocol and connection policy; the engine-owned ExecutionAuthority owns risk enforcement and broker dispatch.
- BrokerContract remains the driver abstraction below the authority; the client-supplied mode is not used to select a broker.

### Socket_X Components
- `src/socketx/MessageEnvelope.js` — envelope schema, validation, factory methods (helloAck, reject, snapshot, ping, fill, positionUpdate, ack).
- `src/socketx/SocketXConnection.js` — per-connection state (runtimeId claim, heartbeat, rate limiter).
- `src/socketx/SocketXServer` — connection lifecycle, handshake (HELLO → HELLO_ACK + SNAPSHOT), command routing, idempotency cache keyed by runtime identity, observer role support, and injected identity resolution.
- `src/socketx/RiskGateway` — maps validated protocol commands to `ExecutionAuthority`; it does not construct, cache, or call brokers directly.
- `engine/core/execution/ExecutionAuthority` — the engine-owned order-entry path; validates account/runtime binding, applies the injected risk engine, and dispatches through the broker held by `RuntimeRegistry`.

### Account Model
- `src/account/Account.js` — Account model with validation (type, brokerBinding, status).
- `src/account/AccountId.js` — Structured account ID generation (`cx_pap_<ulid>` / `cx_liv_<ulid>`) and parsing.
- `src/account/TradingAccountRepository.js` — PostgreSQL-backed CRUD with per-user account limits.
- `src/account/InMemoryAccountRepository.js` — In-memory implementation for testing.

### HTTP Routes
- `src/http/accountRoutes.js` — Exportable Express router for account management.

### Dependency Injection Pattern
Socket_X uses dependency injection for external dependencies to avoid duplicating logic owned by other packages:

**Execution Authority** — `RiskGateway.setExecutionAuthority(authority)`:
- The engine core injects its `ExecutionAuthority` at startup; that authority owns risk checking and dispatch through `RuntimeRegistry`.
- If no authority is configured, `RiskGateway` rejects the command. There is no broker factory, cached-broker, or risk fallback path.

**Identity Resolution** — `SocketXServer` receives the engine-owned `SocketXIdentityResolver`:
- The resolver validates the authenticated principal, account ownership/status, and the selected runtime's user/account/mode binding.
- HELLO_ACK and connection state use the resolved account and runtime identities; the client cannot substitute either identity after the handshake.
- `SocketXServer.setAuthVerifier(fn)` remains a compatibility/test path when no identity resolver is configured; production integration must inject the resolver.

## Boundaries (do not violate without asking Owen)
- Socket_X account IDs and strategy runtime IDs are distinct. HELLO resolves their binding server-side; mode comes from the owned account/runtime records, never client assertion.
- Socket_X policy rules (non-negotiable):
  1. **Idempotency** — duplicate `messageId` rejected with `DUPLICATE_COMMAND` (persists across reconnects).
  2. **Exclusivity** — one controller per `accountId`; second gets `SESSION_CONFLICT`.
  3. **Rate limiting** — token-bucket per connection; over-limit commands get `RATE_LIMITED`.
  4. **Mode-agnostic** — Paper and Live share identical protocol behavior; mode resolved server-side from account.
  5. **Risk gate enforcement** — every trading command passes through `RiskGateway` → `ExecutionAuthority` → the broker registered in `RuntimeRegistry`.
- **Connection roles:** controller (exclusive, can trade) and observer (read-only, max 5 per account).
- **Account model:** Account ID format `cx_pap_<ulid>` / `cx_liv_<ulid>`; mode resolved server-side.
- **Namespace separation:** Socket_X `accountId` is NOT the strategy `runtimeId` (canonical runtime identity is owned by the engine). The identity resolver binds them to an authenticated user and runtime entry; `RiskGateway` passes both separately to `ExecutionAuthority`. Never use the account ID as a substitute for the runtime ID or trust a client-provided binding.
- **Broker credential failures:** `BROKER_UNAUTHORIZED` keeps connection open; `ACCOUNT_DEGRADED` reserved.

## Related Packages
- `corex-broker-contract` — BrokerContract interface, drivers, RuntimeBrokerFactory (this package depends on it)
- `corex-auth` — JWT signing/verification, AES-256-GCM encryption (verifier injected into SocketXServer)
- `corex-market-data` — Market data providers

## Human verification required
- Socket_X: handshake and command routing verified against mock brokers. Real WebSocket transport integration not yet verified end-to-end.
- Account ownership: verified via injected authToken → userId check against accountId ownership.
