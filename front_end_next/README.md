# CoreX Console

Clean replacement frontend under active development. The existing `front_end/` remains untouched until replacement acceptance.

## Local development

1. Copy `.env.example` to `.env.local`; set `COREX_PROXY_TARGET` if the engine is not on localhost:3000.
2. Run `npm install`.
3. Run `npm run dev` (Vite uses port `5174`).
4. Run `npm run build` for typecheck + production build.
5. Run `npm test` for realtime transport unit tests.

Authentication is intentionally in-memory only because the server does not expose a refresh/session restoration contract. Browser WebSocket connections exchange the bearer JWT for a short-lived, single-use ticket through `POST /api/auth/ws-ticket`; reusable JWTs are never placed in URLs. The app owns one realtime client at its root and restores subscriptions after reconnect.

The app does not display fabricated account, balance, position, runtime or market data.
