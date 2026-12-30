import type { RealtimeMessage } from "../../../core/realtime/client";

export interface PlotPoint {
  time: number;
  value: number;
}

export type PlotPlacement = "overlay" | "pane";
export type PlotRenderType = "line" | "histogram" | "area";
export type PlotLineStyle = "solid" | "dashed" | "dotted";
export type PlotPaneMode = "auto" | "overlay" | "separate";

export interface StrategyPlotSeries {
  name: string;
  points: PlotPoint[];
  placement?: PlotPlacement;
  paneName?: string;
  type?: PlotRenderType;
  group?: string;
  min?: number;
  max?: number;
  color?: string;
  lineWidth?: number;
  lineStyle?: PlotLineStyle;
}

export interface StrategyPlotMark {
  time: number;
  name: string;
  message: string;
}

export interface PlotSeriesSettings {
  visible: boolean;
  color: string;
  lineWidth: number;
  lineStyle: PlotLineStyle;
  pane: PlotPaneMode;
  type: PlotRenderType;
}

export const TRADINGVIEW_PLOT_COLORS = [
  "#2962ff", // TradingView blue
  "#ff9800", // Amber / orange (classic fast/slow contrast)
  "#e91e63", // Magenta
  "#26a69a", // Teal
  "#ab47bc", // Violet
  "#ef5350", // Coral red
  "#26c6da", // Cyan
  "#d4e157", // Lime
] as const;

export function defaultPlotColor(name: string, index: number): string {
  const lower = name.toLowerCase();
  if (lower.includes("fast")) return "#2962ff";
  if (lower.includes("slow")) return "#ff9800";
  if (lower.includes("signal")) return "#e91e63";
  if (lower.includes("hist")) return "#26a69a";
  if (lower.includes("upper") || lower.includes("lower")) return "#26c6da";
  return TRADINGVIEW_PLOT_COLORS[index % TRADINGVIEW_PLOT_COLORS.length];
}

export function defaultPlotSettings(
  series: Pick<StrategyPlotSeries, "name" | "color" | "lineWidth" | "lineStyle" | "placement" | "paneName" | "type">,
  index: number,
): PlotSeriesSettings {
  return {
    visible: true,
    color: series.color || defaultPlotColor(series.name, index),
    lineWidth: series.lineWidth && series.lineWidth >= 1 && series.lineWidth <= 4 ? series.lineWidth : 2,
    lineStyle: series.lineStyle || "solid",
    pane: "auto",
    type: series.type || "line",
  };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

export function normalizePlotTime(raw: unknown): number {
  if (raw === null || raw === undefined || raw === "") return NaN;
  const numeric = Number(raw);
  if (Number.isFinite(numeric) && numeric > 0) {
    return numeric < 1_000_000_000_000 ? numeric * 1000 : numeric;
  }
  if (typeof raw === "string" && raw.trim()) {
    const parsed = Date.parse(raw);
    return Number.isFinite(parsed) ? parsed : NaN;
  }
  return NaN;
}

function parseFiniteNumber(raw: unknown): number {
  if (raw === null || raw === undefined || raw === "" || typeof raw === "boolean") return NaN;
  const value = Number(raw);
  return Number.isFinite(value) ? value : NaN;
}

function parsePoint(raw: unknown, fallbackTime?: number): PlotPoint | null {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "number") {
    if (!Number.isFinite(raw) || !fallbackTime || !Number.isFinite(fallbackTime)) return null;
    return { time: fallbackTime, value: raw };
  }
  if (Array.isArray(raw)) {
    const time = normalizePlotTime(raw[0]);
    const value = parseFiniteNumber(raw[1]);
    return Number.isFinite(time) && Number.isFinite(value) ? { time, value } : null;
  }
  const obj = asRecord(raw);
  const time = normalizePlotTime(obj.time ?? obj.timestamp ?? obj.ts ?? fallbackTime);
  const value = parseFiniteNumber(obj.value ?? obj.y ?? obj.price);
  if (!Number.isFinite(time) || !Number.isFinite(value)) return null;
  return { time, value };
}

interface ParsedSeriesMeta {
  placement?: PlotPlacement;
  paneName?: string;
  type?: PlotRenderType;
  group?: string;
  min?: number;
  max?: number;
  color?: string;
  lineWidth?: number;
  lineStyle?: PlotLineStyle;
}

function parseSeriesMeta(raw?: Record<string, unknown>): ParsedSeriesMeta {
  if (!raw) return {};
  const style = asRecord(raw.style);

  const rawPlacement = typeof raw.placement === "string" ? raw.placement.trim().toLowerCase() : "";
  const rawPane = typeof raw.pane === "string" ? raw.pane.trim() : "";
  const rawPaneLower = rawPane.toLowerCase();

  let placement: PlotPlacement | undefined;
  if (rawPlacement === "overlay" || rawPlacement === "pane") {
    placement = rawPlacement;
  } else if (raw.overlay === false || rawPaneLower === "separate" || rawPaneLower === "lower" || rawPaneLower === "pane") {
    placement = "pane";
  } else if (raw.overlay === true || rawPaneLower === "overlay") {
    placement = "overlay";
  } else if (rawPane && rawPaneLower !== "overlay") {
    placement = "pane";
  }

  let paneName: string | undefined;
  if (rawPane) {
    paneName = rawPane;
  } else if (placement === "overlay") {
    paneName = "Overlay";
  } else if (placement === "pane") {
    paneName = "Pane";
  }

  const rawType = typeof (raw.type ?? style.type) === "string"
    ? String(raw.type ?? style.type).trim().toLowerCase()
    : "";
  const type: PlotRenderType | undefined =
    rawType === "line" || rawType === "histogram" || rawType === "area" ? rawType : undefined;

  const group = typeof raw.group === "string" && raw.group.trim() ? raw.group.trim() : undefined;
  const min = parseFiniteNumber(raw.min);
  const max = parseFiniteNumber(raw.max);

  const colorCandidate = style.color ?? raw.color;
  const color = typeof colorCandidate === "string" && colorCandidate.trim() ? colorCandidate.trim() : undefined;

  const thicknessCandidate = parseFiniteNumber(style.thickness ?? style.lineWidth ?? raw.thickness ?? raw.lineWidth);
  const lineWidth = Number.isFinite(thicknessCandidate) && thicknessCandidate > 0
    ? Math.min(4, Math.max(1, thicknessCandidate))
    : undefined;

  const rawLineStyle = typeof (style.lineStyle ?? raw.lineStyle) === "string"
    ? String(style.lineStyle ?? raw.lineStyle).trim().toLowerCase()
    : "";
  const lineStyle: PlotLineStyle | undefined =
    rawLineStyle === "dashed" || rawLineStyle === "dotted" || rawLineStyle === "solid" ? rawLineStyle : undefined;

  return {
    ...(placement ? { placement } : {}),
    ...(paneName ? { paneName } : {}),
    ...(type ? { type } : {}),
    ...(group ? { group } : {}),
    ...(Number.isFinite(min) ? { min } : {}),
    ...(Number.isFinite(max) ? { max } : {}),
    ...(color ? { color } : {}),
    ...(lineWidth ? { lineWidth } : {}),
    ...(lineStyle ? { lineStyle } : {}),
  };
}

function applySeriesMeta(existing: StrategyPlotSeries, meta: ParsedSeriesMeta): StrategyPlotSeries {
  return {
    ...existing,
    ...(meta.placement ? { placement: meta.placement } : {}),
    ...(meta.paneName ? { paneName: meta.paneName } : {}),
    ...(meta.type ? { type: meta.type } : {}),
    ...(meta.group ? { group: meta.group } : {}),
    ...(meta.min !== undefined ? { min: meta.min } : {}),
    ...(meta.max !== undefined ? { max: meta.max } : {}),
    ...(meta.color ? { color: meta.color } : {}),
    ...(meta.lineWidth ? { lineWidth: meta.lineWidth } : {}),
    ...(meta.lineStyle ? { lineStyle: meta.lineStyle } : {}),
  };
}

function mergeSeriesPoints(
  target: Map<string, StrategyPlotSeries>,
  name: string,
  incoming: PlotPoint[],
  meta?: Record<string, unknown>,
) {
  const existing = target.get(name) || { name, points: [] };
  const byTime = new Map<number, number>();
  for (const point of existing.points) {
    byTime.set(point.time, point.value);
  }
  for (const point of incoming) {
    byTime.set(point.time, point.value);
  }
  const merged = Array.from(byTime, ([time, value]) => ({ time, value }))
    .sort((a, b) => a.time - b.time)
    .slice(-1000);

  const parsedMeta = parseSeriesMeta(meta);
  target.set(name, applySeriesMeta({ ...existing, points: merged }, parsedMeta));
}

function ingestSeriesMetadata(
  target: Map<string, StrategyPlotSeries>,
  rawMetadata: unknown,
) {
  if (!rawMetadata) return;
  if (Array.isArray(rawMetadata)) {
    for (const item of rawMetadata) {
      const obj = asRecord(item);
      const name = String(obj.name ?? obj.id ?? obj.series ?? "").trim();
      if (!name) continue;
      const existing = target.get(name);
      if (!existing) continue;
      target.set(name, applySeriesMeta(existing, parseSeriesMeta(obj)));
    }
    return;
  }

  for (const [name, entry] of Object.entries(asRecord(rawMetadata))) {
    const cleanName = name.trim();
    if (!cleanName) continue;
    const obj = asRecord(entry);
    const existing = target.get(cleanName);
    if (!existing) continue;
    target.set(cleanName, applySeriesMeta(existing, parseSeriesMeta(obj)));
  }
}

function ingestSeriesContainer(
  target: Map<string, StrategyPlotSeries>,
  rawSeries: unknown,
  fallbackTime?: number,
) {
  if (!rawSeries) return;

  if (Array.isArray(rawSeries)) {
    for (const item of rawSeries) {
      const obj = asRecord(item);
      const name = String(obj.name ?? obj.id ?? obj.label ?? "").trim();
      if (!name) continue;
      const rawPoints = Array.isArray(obj.points)
        ? obj.points
        : Array.isArray(obj.data)
          ? obj.data
          : Array.isArray(obj.values)
            ? obj.values
            : [];
      const points = rawPoints.flatMap((p) => {
        const parsed = parsePoint(p, fallbackTime);
        return parsed ? [parsed] : [];
      });
      if (!points.length) continue;
      mergeSeriesPoints(target, name, points, obj);
    }
    return;
  }

  for (const [name, entry] of Object.entries(asRecord(rawSeries))) {
    if (Array.isArray(entry)) {
      const points = entry.flatMap((p) => {
        const parsed = parsePoint(p, fallbackTime);
        return parsed ? [parsed] : [];
      });
      if (points.length) mergeSeriesPoints(target, name, points);
    } else if (typeof entry === "number" && Number.isFinite(entry) && fallbackTime && Number.isFinite(fallbackTime)) {
      mergeSeriesPoints(target, name, [{ time: fallbackTime, value: entry }]);
    } else if (entry && typeof entry === "object") {
      const obj = asRecord(entry);
      const rawPoints = Array.isArray(obj.points)
        ? obj.points
        : Array.isArray(obj.data)
          ? obj.data
          : Array.isArray(obj.values)
            ? obj.values
            : null;
      if (rawPoints) {
        const points = rawPoints.flatMap((p) => {
          const parsed = parsePoint(p, fallbackTime);
          return parsed ? [parsed] : [];
        });
        if (points.length) mergeSeriesPoints(target, name, points, obj);
      } else {
        const single = parsePoint(obj, fallbackTime);
        if (single) mergeSeriesPoints(target, name, [single], obj);
      }
    }
  }
}

function ingestMarks(target: StrategyPlotMark[], rawMarks: unknown) {
  if (!Array.isArray(rawMarks)) return;
  for (const rawMark of rawMarks) {
    const mark = asRecord(rawMark);
    const time = normalizePlotTime(mark.time ?? mark.timestamp ?? mark.ts);
    if (!Number.isFinite(time)) continue;
    target.push({
      time,
      name: String(mark.name || mark.label || mark.type || "Mark"),
      message: String(mark.message || mark.detail || ""),
    });
  }
}

export function extractStrategyPlots(
  chartTelemetry: Record<string, unknown>,
  wsPlotEvents: RealtimeMessage[],
  runtimeId?: string,
): { series: StrategyPlotSeries[]; marks: StrategyPlotMark[] } {
  const seriesByName = new Map<string, StrategyPlotSeries>();
  const marks: StrategyPlotMark[] = [];

  // 1. Ingest authoritative REST telemetry plotSnapshot (plus legacy plots/series containers)
  const plotSnapshot = asRecord(chartTelemetry.plotSnapshot);
  const legacyPlots = asRecord(chartTelemetry.plots);

  ingestSeriesContainer(seriesByName, plotSnapshot.series);
  ingestSeriesContainer(seriesByName, chartTelemetry.series);
  ingestSeriesContainer(seriesByName, legacyPlots.series ?? chartTelemetry.plots);

  ingestSeriesMetadata(seriesByName, plotSnapshot.seriesMetadata);
  ingestSeriesMetadata(seriesByName, chartTelemetry.seriesMetadata);
  ingestSeriesMetadata(seriesByName, legacyPlots.seriesMetadata);

  ingestMarks(marks, plotSnapshot.marks);
  ingestMarks(marks, chartTelemetry.marks);
  ingestMarks(marks, legacyPlots.marks);

  // 2. Merge chronological live STRATEGY_PLOT_UPDATE deltas
  for (const event of wsPlotEvents.slice().reverse()) {
    if (event.type !== "STRATEGY_PLOT_UPDATE") continue;
    const payload = asRecord(event.payload);
    const eventRuntimeId = String(event.meta?.runtimeId || payload.runtimeId || "");
    if (runtimeId && eventRuntimeId && eventRuntimeId !== runtimeId) continue;
    const fallbackTime = normalizePlotTime(payload.time ?? payload.timestamp ?? payload.ts ?? event.meta?.ts);
    ingestSeriesContainer(seriesByName, payload.deltas ?? payload.series ?? payload.plots, fallbackTime);
    ingestSeriesMetadata(seriesByName, payload.seriesMetadata);
    ingestMarks(marks, payload.marks);
  }

  // Deduplicate marks by time + name + message, newest first capped at PlotBuffer window (200)
  const seenMarks = new Set<string>();
  const dedupedMarks: StrategyPlotMark[] = [];
  for (const mark of marks.slice().reverse()) {
    const key = `${mark.time}:${mark.name}:${mark.message}`;
    if (seenMarks.has(key)) continue;
    seenMarks.add(key);
    dedupedMarks.push(mark);
    if (dedupedMarks.length >= 200) break;
  }

  return {
    series: Array.from(seriesByName.values()),
    marks: dedupedMarks,
  };
}

/**
 * Resolves whether a plot series draws over the main price canvas ("overlay") or
 * in a dedicated chart-owned pane ("pane"), respecting explicit PlotBuffer placement metadata
 * and user settings overrides.
 */
export function resolveSeriesPlacement(
  series: StrategyPlotSeries,
  preference: PlotPaneMode,
  candleLo: number,
  candleHi: number,
): PlotPlacement {
  if (preference === "overlay") return "overlay";
  if (preference === "separate") return "pane";
  if (series.placement === "overlay" || series.placement === "pane") return series.placement;
  if (series.paneName) {
    const lower = series.paneName.trim().toLowerCase();
    if (lower === "overlay") return "overlay";
    if (lower) return "pane";
  }
  if (!series.points.length || !Number.isFinite(candleLo) || !Number.isFinite(candleHi) || candleHi <= 0) {
    return "overlay";
  }
  let sMin = Infinity;
  let sMax = -Infinity;
  for (const p of series.points) {
    if (p.value < sMin) sMin = p.value;
    if (p.value > sMax) sMax = p.value;
  }
  const span = Math.max(candleHi - candleLo, candleHi * 0.01);
  if (sMax < candleLo - span * 3 || sMin > candleHi + span * 3) {
    return "pane";
  }
  return "overlay";
}

/**
 * Backward-compatible alias returning "overlay" | "separate" for existing callers/tests.
 */
export function resolveSeriesPane(
  series: StrategyPlotSeries,
  preference: PlotPaneMode,
  candleLo: number,
  candleHi: number,
): "overlay" | "separate" {
  return resolveSeriesPlacement(series, preference, candleLo, candleHi) === "overlay"
    ? "overlay"
    : "separate";
}

/**
 * Returns the named chart-owned pane identifier for a series.
 * Series sharing the same named `pane` (or `group` when `pane` is omitted/default "Pane")
 * render together inside one shared chart pane.
 */
export function resolveSeriesPaneId(
  series: StrategyPlotSeries,
  placement: PlotPlacement,
): string {
  if (placement === "overlay") return "Overlay";
  const rawPane = (series.paneName || "").trim();
  const rawPaneLower = rawPane.toLowerCase();
  if (rawPane && !["overlay", "pane", "separate", "lower"].includes(rawPaneLower)) {
    return rawPane;
  }
  if (series.group && series.group.trim()) {
    return series.group.trim();
  }
  if (rawPaneLower === "pane") return "Pane";
  return series.name || "Pane";
}

/**
 * Aligns timestamped plot points onto visible candle bar indices so indicator series
 * track exact candle x-coordinates without shifting when panning or zooming, and without
 * stretching shorter series across warmup gaps.
 */
export function alignSeriesToCandles(
  points: PlotPoint[],
  visibleCandles: Array<{ time: number }>,
  intervalMs: number,
): Array<{ index: number; value: number; time: number }> {
  if (!points.length || !visibleCandles.length) return [];
  const stepMs = intervalMs > 0 ? intervalMs : 60_000;
  const firstTime = visibleCandles[0].time;
  const lastLimit = visibleCandles[visibleCandles.length - 1].time + stepMs;

  const perIndex = new Map<number, { value: number; time: number }>();
  for (const pt of points) {
    if (pt.time < firstTime - stepMs || pt.time > lastLimit) continue;
    let lo = 0;
    let hi = visibleCandles.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (visibleCandles[mid].time <= pt.time) {
        found = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (found < 0) continue;
    const nextTime = found + 1 < visibleCandles.length ? visibleCandles[found + 1].time : visibleCandles[found].time + stepMs;
    if (pt.time <= nextTime) {
      perIndex.set(found, { value: pt.value, time: pt.time });
    }
  }

  return Array.from(perIndex, ([index, data]) => ({ index, ...data }))
    .sort((a, b) => a.index - b.index);
}
