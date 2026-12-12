# B12 — Runtime-owned live candles and browser chart delivery

## Status: IN PROGRESS — local implementation; live cutover pending

Owner / agent: Owen-directed implementation by ChatGPT  
Branch: `engine/s0-safety-net`  
Base / last verified commit: `de33ad847fb9f6e3e694d57c983f48db795925e3`  
Working copy: `C:\Users\SBUM\Desktop\corex`

## Problem

The active `front_end` opened a WebSocket and subscribed to the market channel with `symbols: ["*"]`, but the strategy-owned candle aggregator did not publish `market:candle`. The old `DATA_CANDLE` handler incorrectly wrote candle bid/ask fields into the latest-tick cache. Runtime charts therefore could not render the exact candle stream used by their strategies. A previous diagnosis that symbol subscriptions were missing was incorrect for this checkout.

## Scope

- Keep `StrategyDataManager` as the sole owner of tick-to-candle aggregation.
- Expose detached forming-candle and latest-closed-candle snapshots through the strategy package API.
- Publish runtime-owned forming candle updates after successful strategy market-data processing and publish the completed candle on timeframe rollover.
- Carry runtimeId, userId/accountId metadata, symbol, timeframe, candle-start timestamp, OHLCV and isClosed.
- Deliver runtime candle events only to the owning user and clients subscribed to the symbol and market channel.
- Store browser candle updates by runtimeId and merge them into REST telemetry snapshots without locally rebuilding a competing candle stream.
- Preserve existing WebSocket-only delivery and wildcard symbol subscription behavior already present in the active frontend.

## Implemented

- `packages/corex-strategy-engine/src/StrategyDataManager.js`: added detached `getActiveCandle(symbol)`.
- `packages/corex-strategy-engine/src/Strategy.js`: exposed `getActiveCandle` and `getLatestCandle`.
- `packages/corex-market-data/src/MarketFeed.js`: publishes the forming candle after strategy processing; on timeframe rollover it first publishes the completed candle and then the new forming candle. The completed-bar adapter path also publishes its strategy-consumed bar. Candle publication failures are contained and do not fail strategy tick processing.
- `engine/services/broadcaster.js`: classifies `DATA_CANDLE` as user-scoped; existing symbol and channel subscription gates remain active.
- `events/schema.js`: documents the runtime candle payload contract.
- `front_end/src/store/dataStore.ts`: stores candle updates per runtimeId, upserts by candle timestamp, and clears candle state when the authenticated WebSocket is intentionally disconnected.
- `front_end/src/utils/runtimeCandles.ts`: merges server candles into the REST telemetry snapshot by timestamp.
- `front_end/src/components/run/SingleInstanceChartCard.tsx` and `MonitorSubTab.tsx`: consume runtime-owned candle events instead of independently constructing chart candles from global ticks.

## Verification

- Targeted Jest: 5 suites / 31 tests PASS:
  - `packages/corex-market-data/test/MarketFeed.test.js`
  - `packages/corex-market-data/test/MarketFeedSubscription.test.js`
  - `packages/corex-strategy-engine/test/StrategyDataManager.test.js`
  - `packages/corex-strategy-engine/test/StrategyLiveBarDispatch.test.js`
  - `engine/test/websocketEventContract.test.js`
- Frontend TypeScript check: `npm run lint` in `front_end` — PASS.
- Frontend production build: `npm run build` in `front_end` — PASS; existing Vite large-chunk warning remains.
- Real strategy-package instance test verifies forming candle publication and close publication across a one-minute rollover.
- WebSocket contract test verifies a candle reaches only the owner with the matching market-channel and symbol subscriptions.

## Not yet verified

- The local engine already answers `GET /ping` on port 3000, but it was not started by this session and is not under the managed-process supervisor. Its process has not been restarted because doing so could interrupt active PAPER/LIVE runtimes.
- The frontend dev server was started at `http://127.0.0.1:5173`; browser inspection reaches the authentication screen only. No credentials were supplied, so the authenticated chart was not browser-verified.
- No real provider tick was observed flowing through the modified running engine process. The existing process predates these source edits.
- The code has not been committed or pushed. The working tree was already heavily modified; all unrelated changes were preserved.

## Exact next action

When Owen confirms that restarting the currently running engine is safe (no active runtime that must remain uninterrupted), restart it from `C:\Users\SBUM\Desktop\corex`, authenticate the local frontend, start one PAPER runtime pinned to its account-owned provider connection, and verify that a live tick produces a forming `DATA_CANDLE`, a timeframe rollover produces a closed candle, and the chart updates without a page reload. Then inspect live `FEED_METRICS` delivery and record the observed event/runtime identifiers.

