import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { useRealtimeState } from "../src/core/realtime/state.ts";

test("runtime telemetry is retained separately per runtime and bounded", () => {
  const state = useRealtimeState.getState();
  state.clearActivity();
  for (let index = 0; index < 305; index += 1) {
    state.pushRuntimeTelemetry({
      type: "STRATEGY_METRICS_TICK",
      payload: { runtimeId: "runtime-a", metrics: { equity: index } },
      meta: { eventId: `metrics-${index}`, runtimeId: "runtime-a" },
    });
  }
  state.pushRuntimeTelemetry({
    type: "STRATEGY_PLOT_UPDATE",
    payload: { runtimeId: "runtime-b", series: { fast: [{ time: 1, value: 2 }] } },
    meta: { eventId: "plot-b", runtimeId: "runtime-b" },
  });

  const telemetry = useRealtimeState.getState().runtimeTelemetry;
  assert.equal(telemetry["runtime-a"].metrics.length, 300);
  assert.equal(telemetry["runtime-a"].plots.length, 0);
  assert.equal(telemetry["runtime-b"].plots.length, 1);
});

test("market candle events normalize seconds and preserve OHLC data", () => {
  const state = useRealtimeState.getState();
  state.clearActivity();
  state.pushMarketCandle({
    type: "DATA_CANDLE",
    payload: { symbol: "EURUSD", time: 1795680000, open: 1.1, high: 1.2, low: 1.0, close: 1.15, volume: 8 },
    meta: { eventId: "candle-1" },
  });
  const candles = useRealtimeState.getState().marketCandles.EURUSD;
  assert.equal(candles.length, 1);
  assert.equal(candles[0].time, 1795680000000);
  assert.equal(candles[0].high, 1.2);
  assert.equal(candles[0].close, 1.15);
});

test("identity cleanup clears user-scoped runtime telemetry and market candles", () => {
  const state = useRealtimeState.getState();
  state.clearUserRealtimeState();
  state.pushRuntimeTelemetry({
    type: "STRATEGY_METRICS_TICK",
    payload: { runtimeId: "runtime-a", metrics: { equity: 100 } },
    meta: { eventId: "metric-cleanup", runtimeId: "runtime-a" },
  });
  state.pushMarketCandle({
    type: "DATA_CANDLE",
    payload: { symbol: "BTCUSD", time: 1795680000000, open: 1, high: 2, low: 0.5, close: 1.5 },
    meta: {},
  });
  useRealtimeState.getState().pushActivity({
    type: "SYSTEM_LOG",
    payload: { message: "test" },
    meta: { eventId: "activity-only" },
  });
  useRealtimeState.getState().clearActivity();
  assert.equal(useRealtimeState.getState().activity.length, 0);
  assert.equal(useRealtimeState.getState().runtimeTelemetry["runtime-a"].metrics.length, 1);
  assert.equal(useRealtimeState.getState().marketCandles.BTCUSD.length, 1);

  useRealtimeState.getState().clearUserRealtimeState();
  assert.deepEqual(useRealtimeState.getState().runtimeTelemetry, {});
  assert.deepEqual(useRealtimeState.getState().marketCandles, {});
});

test("workspace routes preserve visited pages and the Monaco host is not keyed by strategy ID", () => {
  const app = readFileSync(new URL("../src/app/App.tsx", import.meta.url), "utf8");
  const strategies = readFileSync(new URL("../src/features/strategies/pages/StrategiesPage.tsx", import.meta.url), "utf8");
  const editor = readFileSync(new URL("../src/features/strategies/components/CodeEditor.tsx", import.meta.url), "utf8");
  assert.match(app, /function PersistentPages/);
  assert.match(app, /hidden=\{page\.path !== pagePath\}/);
  assert.match(strategies, /documentId=\{activeDoc\.id\}/);
  assert.doesNotMatch(strategies, /<CodeEditor\s+key=/);
  assert.match(editor, /\[documentId\]/);
});

test("Analysis consumes websocket state and reconciles REST snapshots while supporting backtests", () => {
  const analysis = readFileSync(new URL("../src/features/analysis/pages/AnalysisPage.tsx", import.meta.url), "utf8");
  const realtime = readFileSync(new URL("../src/core/realtime/state.ts", import.meta.url), "utf8");
  const launcher = readFileSync(new URL("../src/features/analysis/pages/BacktestLauncher.tsx", import.meta.url), "utf8");
  const api = readFileSync(new URL("../src/core/api/backtests.ts", import.meta.url), "utf8");
  assert.match(analysis, /useRealtimeState/);
  assert.match(analysis, /refetchInterval: selectedRuntime \? 15_000 : false/);
  assert.match(realtime, /pushMarketCandle/);
  assert.match(analysis, /BacktestLauncher/);
  assert.match(launcher, /backtestsApi\.run/);
  assert.match(launcher, /backtestsApi\.jobs/);
  assert.match(launcher, /backtestsApi\.cancel/);
  assert.match(api, /async upload/);
  assert.match(api, /async run/);
  assert.match(api, /async jobs/);
});
