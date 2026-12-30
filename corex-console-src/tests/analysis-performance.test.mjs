import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { useRealtimeState } from "../src/core/realtime/state.ts";
import {
  alignSeriesToCandles,
  defaultPlotSettings,
  extractStrategyPlots,
  resolveSeriesPane,
  resolveSeriesPaneId,
  resolveSeriesPlacement,
} from "../src/features/analysis/lib/strategyPlots.ts";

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

test("Analysis consumes websocket state and reconciles REST snapshots without routine 15s polling", () => {
  const analysis = readFileSync(new URL("../src/features/analysis/pages/AnalysisPage.tsx", import.meta.url), "utf8");
  const realtime = readFileSync(new URL("../src/core/realtime/state.ts", import.meta.url), "utf8");
  const launcher = readFileSync(new URL("../src/features/analysis/pages/BacktestLauncher.tsx", import.meta.url), "utf8");
  const api = readFileSync(new URL("../src/core/api/backtests.ts", import.meta.url), "utf8");
  assert.match(analysis, /useRealtimeState/);
  assert.doesNotMatch(analysis, /15_000/);
  assert.match(analysis, /exportTradesCsv/);
  assert.match(realtime, /pushMarketCandle/);
  assert.match(analysis, /BacktestLauncher/);
  assert.match(launcher, /backtestsApi\.run/);
  assert.match(launcher, /backtestsApi\.jobs/);
  assert.match(launcher, /backtestsApi\.cancel/);
  assert.match(api, /async upload/);
  assert.match(api, /async run/);
  assert.match(api, /async jobs/);
});

test("extractStrategyPlots merges REST snapshot and WS STRATEGY_PLOT_UPDATE series and marks cleanly", () => {
  const result = extractStrategyPlots(
    {
      series: {
        "fast EMA": [{ time: 1700000000, value: 1.081 }, { time: 1700000060, value: 1.082 }],
      },
      marks: [{ time: 1700000060, name: "Cross", message: "Golden cross" }],
    },
    [
      {
        type: "STRATEGY_PLOT_UPDATE",
        payload: {
          series: {
            "fast EMA": [{ time: 1700000120000, value: 1.0835 }],
            "slow EMA": [{ time: 1700000000000, value: 1.0805 }, { time: 1700000120000, value: 1.0815 }],
          },
        },
        meta: { eventId: "p1", ts: 1700000120000 },
      },
    ],
  );

  assert.equal(result.series.length, 2);
  const fast = result.series.find((s) => s.name === "fast EMA");
  const slow = result.series.find((s) => s.name === "slow EMA");
  assert.equal(fast?.points.length, 3);
  assert.equal(fast?.points[0].time, 1700000000000);
  assert.equal(slow?.points.length, 2);
  assert.equal(result.marks.length, 1);
  assert.equal(result.marks[0].name, "Cross");
});

test("alignSeriesToCandles maps timestamps to visible candle indices and resolveSeriesPane places EMAs on price overlay", () => {
  const candles = [
    { time: 1700000000000 },
    { time: 1700000060000 },
    { time: 1700000120000 },
  ];
  const aligned = alignSeriesToCandles(
    [
      { time: 1700000000000, value: 1.081 },
      { time: 1700000120000, value: 1.083 },
    ],
    candles,
    60_000,
  );
  assert.deepEqual(
    aligned.map((a) => ({ index: a.index, value: a.value })),
    [{ index: 0, value: 1.081 }, { index: 2, value: 1.083 }],
  );

  const emaSeries = { name: "fast EMA", points: [{ time: 1, value: 1.082 }] };
  const rsiSeries = { name: "RSI", points: [{ time: 1, value: 55 }] };
  assert.equal(resolveSeriesPane(emaSeries, "auto", 1.078, 1.088), "overlay");
  assert.equal(resolveSeriesPane(rsiSeries, "auto", 1.078, 1.088), "separate");
  assert.equal(resolveSeriesPane(rsiSeries, "overlay", 1.078, 1.088), "overlay");

  const fastDefaults = defaultPlotSettings(emaSeries, 0);
  const slowDefaults = defaultPlotSettings({ name: "slow EMA", points: [] }, 1);
  assert.notEqual(fastDefaults.color, slowDefaults.color);
});

test("Analysis wires plotSeries directly onto PriceChart and exposes chart plot settings", () => {
  const analysis = readFileSync(new URL("../src/features/analysis/pages/AnalysisPage.tsx", import.meta.url), "utf8");
  const charts = readFileSync(new URL("../src/features/analysis/pages/analysisCharts.tsx", import.meta.url), "utf8");
  assert.match(analysis, /plotSeries=\{strategyPlots\.series\}/);
  assert.match(analysis, /PlotSettingsPopover/);
  assert.match(charts, /aria-label="Chart plots"/);
  assert.match(charts, /onOpenPlotSettings/);
});

test("extractStrategyPlots ingests plotSnapshot, seriesMetadata, deltas, runtimeId isolation, and rejects null/empty points", () => {
  const result = extractStrategyPlots(
    {
      plotSnapshot: {
        series: {
          fastEma: [
            { time: 1700000000000, value: null },
            { time: 1700000060000, value: "" },
            { time: 1700000120000, value: 44834.14 },
          ],
          macdHist: [{ time: 1700000120000, value: 12.4 }],
          rsi: [{ time: 1700000120000, value: 58.2 }],
        },
        seriesMetadata: {
          fastEma: { placement: "overlay", pane: "Overlay", type: "line", style: { color: "#3B82F6", thickness: 2 } },
          macdHist: { placement: "pane", pane: "MACD", group: "momentum", type: "histogram", style: { color: "#26a69a" } },
          rsi: { placement: "pane", pane: "RSI", type: "area", min: 0, max: 100 },
        },
        marks: [{ time: 1700000120000, name: "entry", message: "Signal" }],
      },
    },
    [
      {
        type: "STRATEGY_PLOT_UPDATE",
        payload: {
          runtimeId: "rt-other",
          deltas: { fastEma: [{ time: 1700000180000, value: 99999 }] },
        },
        meta: { eventId: "p-other", runtimeId: "rt-other" },
      },
      {
        type: "STRATEGY_PLOT_UPDATE",
        payload: {
          runtimeId: "rt-1",
          deltas: {
            fastEma: [{ time: 1700000180000, value: 44840.5 }],
            macdLine: [{ time: 1700000180000, value: 18.2 }],
          },
          seriesMetadata: {
            macdLine: { placement: "pane", pane: "MACD", group: "momentum", type: "line" },
          },
        },
        meta: { eventId: "p-rt1", runtimeId: "rt-1" },
      },
    ],
    "rt-1",
  );

  const fast = result.series.find((s) => s.name === "fastEma");
  const macdHist = result.series.find((s) => s.name === "macdHist");
  const macdLine = result.series.find((s) => s.name === "macdLine");
  const rsi = result.series.find((s) => s.name === "rsi");

  assert.equal(fast?.points.length, 2);
  assert.equal(fast?.points[0].value, 44834.14);
  assert.equal(fast?.points[1].value, 44840.5);
  assert.equal(fast?.color, "#3B82F6");
  assert.equal(fast?.lineWidth, 2);

  assert.equal(resolveSeriesPlacement(fast, "auto", 44700, 44900), "overlay");
  assert.equal(resolveSeriesPlacement(macdHist, "auto", 44700, 44900), "pane");
  assert.equal(resolveSeriesPaneId(macdHist, "pane"), "MACD");
  assert.equal(resolveSeriesPaneId(macdLine, "pane"), "MACD");
  assert.equal(resolveSeriesPaneId(rsi, "pane"), "RSI");
  assert.equal(macdHist?.type, "histogram");
  assert.equal(rsi?.type, "area");
  assert.equal(rsi?.min, 0);
  assert.equal(rsi?.max, 100);
});
