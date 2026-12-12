export interface RuntimeMarketTick {
  symbol?: string;
  price?: number;
  close?: number;
  bid?: number;
  ask?: number;
  time?: number;
  timestamp?: number;
  volume?: number;
}

export interface RuntimeMarketCandle {
  runtimeId?: string;
  symbol?: string;
  timeframe?: string;
  time?: number;
  timestamp?: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume?: number;
  isClosed?: boolean;
}

const TIMEFRAME_MS: Record<string, number> = {
  "1m": 60_000,
  "5m": 300_000,
  "15m": 900_000,
  "1h": 3_600_000,
  "4h": 14_400_000,
  "1d": 86_400_000,
};

const canonicalSymbol = (value: unknown) =>
  String(value || "").toUpperCase().replace(/[\/_.-]/g, "");

export function applyRuntimeTick(telemetry: any, tick: RuntimeMarketTick | undefined) {
  if (!telemetry || !tick) return telemetry;
  if (tick.symbol && canonicalSymbol(tick.symbol) !== canonicalSymbol(telemetry.symbol)) return telemetry;

  const rawTime = Number(tick.time ?? tick.timestamp ?? Date.now());
  const timeMs = rawTime < 1e12 ? rawTime * 1000 : rawTime;
  const price = Number(tick.price ?? tick.close ?? (
    Number.isFinite(Number(tick.bid)) && Number.isFinite(Number(tick.ask)) && Number(tick.bid) > 0 && Number(tick.ask) > 0
      ? (Number(tick.bid) + Number(tick.ask)) / 2
      : tick.bid ?? tick.ask
  ));
  if (!Number.isFinite(timeMs) || !Number.isFinite(price) || price <= 0) return telemetry;

  const timeframe = String(telemetry.timeframe || "1m").toLowerCase();
  const bucketMs = TIMEFRAME_MS[timeframe] || TIMEFRAME_MS["1m"];
  const bucket = Math.floor(timeMs / bucketMs) * bucketMs;
  const candles = Array.isArray(telemetry.candles) ? [...telemetry.candles] : [];
  const last = candles[candles.length - 1];

  if (last && Number(last.time) > bucket) return telemetry;

  if (last && Number(last.time) === bucket) {
    candles[candles.length - 1] = {
      ...last,
      high: Math.max(Number(last.high), price),
      low: Math.min(Number(last.low), price),
      close: price,
      volume: Number(last.volume || 0) + Number(tick.volume || 0),
    };
  } else {
    candles.push({
      symbol: telemetry.symbol,
      time: bucket,
      open: price,
      high: price,
      low: price,
      close: price,
      volume: Number(tick.volume || 0),
    });
  }

  const activeCandle = candles[candles.length - 1];
  return {
    ...telemetry,
    candles: candles.slice(-600),
    activeCandle,
    lastTick: { ...tick, time: timeMs, price },
    lastPrice: price,
  };
}

export function applyRuntimeCandle(telemetry: any, candle: RuntimeMarketCandle | undefined) {
  if (!telemetry || !candle) return telemetry;
  if (candle.symbol && canonicalSymbol(candle.symbol) !== canonicalSymbol(telemetry.symbol)) return telemetry;

  const rawTime = Number(candle.time ?? candle.timestamp);
  const time = rawTime > 0 && rawTime < 1e12 ? rawTime * 1000 : rawTime;
  const values = [Number(candle.open), Number(candle.high), Number(candle.low), Number(candle.close)];
  if (!Number.isFinite(time) || !values.every(Number.isFinite)) return telemetry;

  const normalized = {
    ...candle,
    symbol: telemetry.symbol || candle.symbol,
    time,
    open: values[0],
    high: values[1],
    low: values[2],
    close: values[3],
    volume: Number(candle.volume || 0),
  };
  const candles = Array.isArray(telemetry.candles) ? [...telemetry.candles] : [];
  const existingIndex = candles.findIndex((item: any) => Number(item.time) === time);
  if (existingIndex >= 0) candles[existingIndex] = { ...candles[existingIndex], ...normalized };
  else candles.push(normalized);
  candles.sort((a: any, b: any) => Number(a.time) - Number(b.time));

  return {
    ...telemetry,
    candles: candles.slice(-600),
    activeCandle: candle.isClosed ? telemetry.activeCandle : normalized,
    lastPrice: normalized.close,
  };
}
