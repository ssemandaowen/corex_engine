import { create } from "zustand";
import type { RealtimeMessage, RealtimeStatus } from "./client";

interface RuntimeTelemetry {
  metrics: RealtimeMessage[];
  plots: RealtimeMessage[];
}

export interface MarketCandle {
  symbol: string;
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

interface RealtimeState {
  status: RealtimeStatus;
  activity: RealtimeMessage[];
  runtimeTelemetry: Record<string, RuntimeTelemetry>;
  marketCandles: Record<string, MarketCandle[]>;
  setStatus: (status: RealtimeStatus) => void;
  pushActivity: (message: RealtimeMessage) => void;
  pushRuntimeTelemetry: (message: RealtimeMessage) => void;
  pushMarketCandle: (message: RealtimeMessage) => void;
  clearActivity: () => void;
  clearUserRealtimeState: () => void;
}

const EMPTY_CANDLES: MarketCandle[] = [];

export const useRealtimeState = create<RealtimeState>((set) => ({
  status: "offline",
  activity: [],
  runtimeTelemetry: {},
  marketCandles: {},
  setStatus: (status) => set({ status }),
  pushActivity: (message) => set((state) => {
    const eventId = message.meta?.eventId;
    if (eventId && state.activity.some((item) => item.meta?.eventId === eventId)) return state;
    return { activity: [message, ...state.activity].slice(0, 100) };
  }),
  pushRuntimeTelemetry: (message) => set((state) => {
    const payload = message.payload && typeof message.payload === "object"
      ? message.payload as Record<string, unknown>
      : {};
    const runtimeId = String(message.meta?.runtimeId || payload.runtimeId || "");
    if (!runtimeId) return state;
    const kind = message.type.toUpperCase() === "STRATEGY_METRICS_TICK" ? "metrics" : "plots";
    const current = state.runtimeTelemetry[runtimeId] || { metrics: [], plots: [] };
    const existing = current[kind];
    const eventId = message.meta?.eventId;
    if (eventId && existing.some((item) => item.meta?.eventId === eventId)) return state;
    return {
      runtimeTelemetry: {
        ...state.runtimeTelemetry,
        [runtimeId]: { ...current, [kind]: [message, ...existing].slice(0, 300) },
      },
    };
  }),
  pushMarketCandle: (message) => set((state) => {
    const payload = message.payload && typeof message.payload === "object"
      ? message.payload as Record<string, unknown>
      : {};
    const nested = payload.candle && typeof payload.candle === "object"
      ? payload.candle as Record<string, unknown>
      : payload;
    const symbol = String(nested.symbol || payload.symbol || "").trim().toUpperCase();
    const rawTime = Number(nested.time ?? nested.timestamp ?? nested.ts ?? message.meta?.ts);
    const time = rawTime > 0 && rawTime < 1_000_000_000_000 ? rawTime * 1000 : rawTime;
    if (!symbol || !Number.isFinite(time)) return state;
    const previous = state.marketCandles[symbol] || [];
    const isTick = message.type.toUpperCase() === "DATA_TICK";
    let candle: MarketCandle;
    if (isTick) {
      const price = Number(nested.price ?? nested.mid ?? nested.close);
      if (!Number.isFinite(price) || price <= 0) return state;
      const bucket = Math.floor(time / 60_000) * 60_000;
      const current = previous.find((item) => item.time === bucket);
      candle = current
        ? { ...current, high: Math.max(current.high, price), low: Math.min(current.low, price), close: price, volume: current.volume + Number(nested.volume || 0) }
        : { symbol, time: bucket, open: price, high: price, low: price, close: price, volume: Number(nested.volume || 0) };
    } else {
      const open = Number(nested.open);
      const high = Number(nested.high);
      const low = Number(nested.low);
      const close = Number(nested.close);
      if (![open, high, low, close].every(Number.isFinite)) return state;
      candle = { symbol, time, open, high, low, close, volume: Number(nested.volume || 0) };
    }
    const withoutSameTime = previous.filter((item) => item.time !== candle.time);
    return {
      marketCandles: {
        ...state.marketCandles,
        [symbol]: [...withoutSameTime, candle].sort((a, b) => a.time - b.time).slice(-1000),
      },
    };
  }),
  clearActivity: () => set({ activity: [] }),
  clearUserRealtimeState: () => set({ activity: [], runtimeTelemetry: {}, marketCandles: {} }),
}));

export { EMPTY_CANDLES };
