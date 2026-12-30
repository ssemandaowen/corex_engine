import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import { BarChart3, ChevronsRight, Eye, EyeOff, Loader2, Radio, RotateCcw, Settings2, ZoomIn, ZoomOut } from "lucide-react";
import { readCssToken, useThemeStore } from "../../../core/theme/theme";
import {
  alignSeriesToCandles,
  defaultPlotSettings,
  resolveSeriesPaneId,
  resolveSeriesPlacement,
  type PlotLineStyle,
  type PlotPlacement,
  type PlotRenderType,
  type PlotSeriesSettings,
  type StrategyPlotSeries,
} from "../lib/strategyPlots";

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface ChartMark {
  time: number;
  name: string;
  message: string;
}

const AXIS_W = 72;
const TIME_H = 24;
const PAD_T = 14;
const DEFAULT_BARS = 120;
const MIN_BARS = 20;

const clamp = (value: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, value));

function niceStep(rough: number) {
  if (!Number.isFinite(rough) || rough <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(rough));
  const fraction = rough / pow;
  return (fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10) * pow;
}

function decimalsFor(step: number) {
  return clamp(Math.ceil(-Math.log10(step) - 1e-9), 0, 8);
}

function formatTick(time: number, spanMs: number) {
  const date = new Date(time);
  return spanMs > 36 * 3_600_000
    ? date.toLocaleDateString([], { month: "short", day: "numeric" })
    : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function formatCompact(value: number) {
  return value.toLocaleString(undefined, { notation: "compact", maximumFractionDigits: 2 });
}

interface ScaleInfo {
  lo: number;
  hi: number;
  ticks: number[];
  decimals: number;
  label: number;
  maxVol: number;
}

interface AlignedPlotSeries {
  series: StrategyPlotSeries;
  settings: PlotSeriesSettings;
  placement: PlotPlacement;
  paneId: string;
  renderType: PlotRenderType;
  aligned: Array<{ index: number; value: number; time: number }>;
  latestValue: number | null;
}

interface SubPaneLayout {
  id: string;
  top: number;
  height: number;
  lo: number;
  hi: number;
  plots: AlignedPlotSeries[];
}

function lineDashFor(style: PlotLineStyle): number[] {
  if (style === "dashed") return [6, 4];
  if (style === "dotted") return [2, 3];
  return [];
}

function fmtPlotValue(value: number, priceDecimals: number): string {
  if (!Number.isFinite(value)) return "—";
  if (Math.abs(value) >= 1000) return value.toLocaleString(undefined, { maximumFractionDigits: 2 });
  return value.toFixed(clamp(priceDecimals, 2, 6));
}

function drawPlotSeries(
  ctx: CanvasRenderingContext2D,
  plot: AlignedPlotSeries,
  xOf: (index: number) => number,
  yOf: (value: number) => number,
  loVal: number,
  hiVal: number,
  barStep: number,
) {
  if (!plot.aligned.length) return;
  const renderType = plot.renderType;

  if (renderType === "histogram") {
    const baselineVal = loVal <= 0 && hiVal >= 0 ? 0 : loVal;
    const baseY = yOf(baselineVal);
    const barW = Math.max(1.5, Math.min(18, barStep * 0.56));
    const halfW = barW / 2;
    ctx.save();
    ctx.fillStyle = plot.settings.color;
    ctx.globalAlpha = 0.72;
    for (const pt of plot.aligned) {
      const cx = xOf(pt.index);
      const py = yOf(pt.value);
      const top = Math.min(py, baseY);
      const h = Math.max(1.2, Math.abs(baseY - py));
      ctx.fillRect(cx - halfW, top, barW, h);
    }
    ctx.restore();
    return;
  }

  // Group into contiguous segments (gap-preserving: break when candle indices skip)
  const segments: Array<Array<{ index: number; value: number }>> = [];
  let current: Array<{ index: number; value: number }> = [];
  let prevIdx = -2;
  for (const pt of plot.aligned) {
    if (pt.index - prevIdx > 1 && current.length) {
      segments.push(current);
      current = [];
    }
    current.push(pt);
    prevIdx = pt.index;
  }
  if (current.length) segments.push(current);

  if (renderType === "area") {
    const baselineVal = loVal <= 0 && hiVal >= 0 ? 0 : loVal;
    const baseY = yOf(baselineVal);
    ctx.save();
    ctx.fillStyle = plot.settings.color;
    ctx.globalAlpha = 0.16;
    for (const seg of segments) {
      if (seg.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(xOf(seg[0].index), baseY);
      for (const pt of seg) {
        ctx.lineTo(xOf(pt.index), yOf(pt.value));
      }
      ctx.lineTo(xOf(seg[seg.length - 1].index), baseY);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  ctx.save();
  ctx.strokeStyle = plot.settings.color;
  ctx.lineWidth = plot.settings.lineWidth;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.setLineDash(lineDashFor(plot.settings.lineStyle));
  ctx.beginPath();
  for (const seg of segments) {
    if (!seg.length) continue;
    ctx.moveTo(xOf(seg[0].index), yOf(seg[0].value));
    for (let i = 1; i < seg.length; i += 1) {
      ctx.lineTo(xOf(seg[i].index), yOf(seg[i].value));
    }
  }
  ctx.stroke();

  for (const seg of segments) {
    if (seg.length === 1) {
      const only = seg[0];
      ctx.fillStyle = plot.settings.color;
      ctx.beginPath();
      ctx.arc(xOf(only.index), yOf(only.value), Math.max(2.5, plot.settings.lineWidth + 1), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

/**
 * High-DPI HTML5 Canvas Candlestick Chart with dual-layer rendering:
 * - Base layer draws grid, axes, volume histogram, candles, strategy overlays, named sub-panes, marks, and price pills.
 * - Overlay layer draws interactive 60fps crosshair + price/pane/time pills without React re-renders.
 */
export function PriceChart({
  candles,
  marks,
  plotSeries = [],
  plotSettings = {},
  onTogglePlotVisibility,
  onOpenPlotSettings,
  timeframeMs = 60_000,
  title,
  marketSourceLabel,
  runtimeKey,
  loading,
  notice,
  streamStatus = "connected",
  lastUpdatedAt = null,
}: {
  candles: Candle[];
  marks: ChartMark[];
  plotSeries?: StrategyPlotSeries[];
  plotSettings?: Record<string, PlotSeriesSettings>;
  onTogglePlotVisibility?: (name: string) => void;
  onOpenPlotSettings?: (name: string) => void;
  timeframeMs?: number;
  title: string;
  marketSourceLabel?: string;
  runtimeKey?: string;
  loading?: boolean;
  notice?: string;
  streamStatus?: string;
  lastUpdatedAt?: number | null;
}) {
  const theme = useThemeStore((state) => state.theme);
  const hostRef = useRef<HTMLDivElement>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<{ x: number; shift: number } | null>(null);
  const hoverRef = useRef<{ x: number; y: number; index: number } | null>(null);
  const rafRef = useRef<number | null>(null);

  const [size, setSize] = useState({ w: 0, h: 0 });
  const [barsWanted, setBarsWanted] = useState(DEFAULT_BARS);
  const [offset, setOffset] = useState(0);
  const [hoverIndex, setHoverIndex] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);
  const [showVolume, setShowVolume] = useState(true);
  const [nowClock, setNowClock] = useState(() => Date.now());

  // Reset pan/zoom cleanly when switching runtimes
  useEffect(() => {
    setBarsWanted(DEFAULT_BARS);
    setOffset(0);
    hoverRef.current = null;
    setHoverIndex(null);
  }, [runtimeKey]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowClock(Date.now()), 5000);
    return () => window.clearInterval(timer);
  }, []);

  const total = candles.length;
  const count = Math.max(1, Math.min(barsWanted, total));
  const maxShift = Math.max(0, total - count);
  const shift = Math.min(offset, maxShift);
  const end = total - shift;
  const start = Math.max(0, end - count);
  const view = useMemo(() => candles.slice(start, end), [candles, start, end]);

  const live = useRef({ count: 1, total: 0, shift: 0, plotW: 0 });
  const plotW = Math.max(0, size.w - AXIS_W);
  const plotH = Math.max(0, size.h - TIME_H);
  live.current = { count, total, shift, plotW };

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      setSize({ w: Math.floor(entry.contentRect.width), h: Math.floor(entry.contentRect.height) });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Pointer-centered wheel zoom
  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const { count: current, total: length, shift: curShift, plotW: curPlotW } = live.current;
      if (length < 2 || curPlotW <= 0) return;
      const rect = el.getBoundingClientRect();
      const relX = clamp((event.clientX - rect.left) / curPlotW, 0, 1);
      const nextCount = clamp(
        event.deltaY > 0 ? Math.ceil(current * 1.14) : Math.floor(current / 1.14),
        Math.min(MIN_BARS, length),
        length,
      );
      const deltaBars = nextCount - current;
      const nextShift = clamp(Math.round(curShift - deltaBars * (1 - relX)), 0, Math.max(0, length - nextCount));
      setBarsWanted(nextCount);
      setOffset(nextShift);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const candleIntervalMs = useMemo(() => {
    if (view.length > 1) {
      const diff = (view[view.length - 1].time - view[0].time) / (view.length - 1);
      if (diff > 0) return diff;
    }
    return timeframeMs > 0 ? timeframeMs : 60_000;
  }, [view, timeframeMs]);

  const candleBounds = useMemo(() => {
    let lo = Infinity;
    let hi = -Infinity;
    let maxVol = 0;
    for (const candle of view) {
      lo = Math.min(lo, candle.low);
      hi = Math.max(hi, candle.high);
      maxVol = Math.max(maxVol, candle.volume);
    }
    return { lo, hi, maxVol };
  }, [view]);

  const resolvedPlots = useMemo<AlignedPlotSeries[]>(() => {
    if (!plotSeries.length) return [];
    return plotSeries.map((series, index) => {
      const settings = plotSettings[series.name] ?? defaultPlotSettings(series, index);
      const placement = resolveSeriesPlacement(series, settings.pane, candleBounds.lo, candleBounds.hi);
      const paneId = resolveSeriesPaneId(series, placement);
      const renderType: PlotRenderType = settings.type || series.type || "line";
      const aligned = alignSeriesToCandles(series.points, view, candleIntervalMs);
      const latestValue = series.points.length ? series.points[series.points.length - 1].value : null;
      return { series, settings, placement, paneId, renderType, aligned, latestValue };
    });
  }, [plotSeries, plotSettings, candleBounds.lo, candleBounds.hi, view, candleIntervalMs]);

  // Group visible non-overlay series into ordered named sub-panes below the main price chart
  const subPaneGroups = useMemo(() => {
    const grouped = new Map<string, AlignedPlotSeries[]>();
    for (const plot of resolvedPlots) {
      if (!plot.settings.visible || plot.placement !== "pane" || !plot.aligned.length) continue;
      const list = grouped.get(plot.paneId) || [];
      list.push(plot);
      grouped.set(plot.paneId, list);
    }
    return Array.from(grouped, ([id, plots]) => ({ id, plots }));
  }, [resolvedPlots]);

  const subPaneHeight = useMemo(() => {
    if (!subPaneGroups.length || plotH <= 180) return 0;
    const maxTotalSubH = Math.floor(plotH * 0.46);
    const targetPerPane = Math.round(plotH * (subPaneGroups.length === 1 ? 0.22 : 0.16));
    return clamp(Math.min(targetPerPane, Math.floor(maxTotalSubH / subPaneGroups.length)), 48, 150);
  }, [subPaneGroups.length, plotH]);

  const totalSubPaneH = subPaneGroups.length * subPaneHeight;
  const mainPlotH = Math.max(0, plotH - totalSubPaneH);
  const hasVolume = showVolume && view.some((candle) => candle.volume > 0);
  const volH = hasVolume ? Math.round(mainPlotH * 0.16) : 0;
  const priceH = Math.max(0, mainPlotH - PAD_T - volH);
  const barStep = plotW / (count + 3);

  const scale = useMemo<ScaleInfo | null>(() => {
    if (!view.length || priceH < 40 || plotW < 40) return null;
    let lo = candleBounds.lo;
    let hi = candleBounds.hi;
    for (const plot of resolvedPlots) {
      if (!plot.settings.visible || plot.placement !== "overlay") continue;
      for (const pt of plot.aligned) {
        lo = Math.min(lo, pt.value);
        hi = Math.max(hi, pt.value);
      }
    }
    const pad = ((hi - lo) || Math.abs(hi) * 0.002 || 1) * 0.08;
    lo -= pad;
    hi += pad;
    const step = niceStep((hi - lo) / Math.max(3, Math.floor(priceH / 56)));
    const ticks: number[] = [];
    for (let value = Math.ceil(lo / step) * step; value <= hi; value += step) ticks.push(value);
    const decimals = decimalsFor(step);
    return { lo, hi, ticks, decimals, label: clamp(decimals + 1, 2, 6), maxVol: candleBounds.maxVol };
  }, [view, candleBounds, resolvedPlots, priceH, plotW]);

  const subPanes = useMemo<SubPaneLayout[]>(() => {
    if (!subPaneHeight || !subPaneGroups.length) return [];
    return subPaneGroups.map((group, idx) => {
      let dataMin = Infinity;
      let dataMax = -Infinity;
      let explicitMin = Infinity;
      let explicitMax = -Infinity;
      for (const plot of group.plots) {
        if (plot.series.min !== undefined && Number.isFinite(plot.series.min)) {
          explicitMin = Math.min(explicitMin, plot.series.min);
        }
        if (plot.series.max !== undefined && Number.isFinite(plot.series.max)) {
          explicitMax = Math.max(explicitMax, plot.series.max);
        }
        for (const pt of plot.aligned) {
          dataMin = Math.min(dataMin, pt.value);
          dataMax = Math.max(dataMax, pt.value);
        }
      }
      const hasExplicitMin = Number.isFinite(explicitMin);
      const hasExplicitMax = Number.isFinite(explicitMax);
      let lo = hasExplicitMin ? Math.min(explicitMin, dataMin) : dataMin;
      let hi = hasExplicitMax ? Math.max(explicitMax, dataMax) : dataMax;
      const span = (hi - lo) || Math.abs(hi) * 0.05 || 1;
      if (!hasExplicitMin) lo -= span * 0.12;
      if (!hasExplicitMax) hi += span * 0.12;
      if (lo === hi) {
        lo -= 1;
        hi += 1;
      }
      return {
        id: group.id,
        top: mainPlotH + idx * subPaneHeight,
        height: subPaneHeight,
        lo,
        hi,
        plots: group.plots,
      };
    });
  }, [subPaneGroups, subPaneHeight, mainPlotH]);

  const timeTicks = useMemo(() => {
    if (!view.length || plotW < 80) return [];
    const wanted = clamp(Math.floor(plotW / 120), 2, 8);
    const span = view[view.length - 1].time - view[0].time;
    const picks = new Set<number>();
    for (let k = 0; k < wanted; k += 1) picks.add(Math.round((k * (view.length - 1)) / Math.max(1, wanted - 1)));
    return [...picks].map((index) => ({ index, label: formatTick(view[index].time, span) }));
  }, [view, plotW]);

  const placedMarks = useMemo(() => {
    if (!view.length || !marks.length) return [];
    const interval = view.length > 1 ? (view[view.length - 1].time - view[0].time) / (view.length - 1) : 60_000;
    const stacks = new Map<number, number>();
    const out: Array<{ index: number; level: number; mark: ChartMark }> = [];
    for (const mark of marks) {
      let found = -1;
      for (let i = view.length - 1; i >= 0; i -= 1) {
        if (view[i].time <= mark.time) { found = i; break; }
      }
      if (found < 0 || mark.time > view[found].time + interval) continue;
      const level = stacks.get(found) ?? 0;
      stacks.set(found, level + 1);
      out.push({ index: found, level, mark });
    }
    return out.slice(0, 40);
  }, [marks, view]);

  const colors = useMemo(() => ({
    bg: readCssToken("--cx-chart-bg", "#0c121a"),
    grid: readCssToken("--cx-chart-grid", "rgba(132,150,176,0.09)"),
    axis: readCssToken("--cx-chart-axis", "#7b8ba1"),
    border: readCssToken("--cx-border", "#212d3d"),
    up: readCssToken("--cx-chart-up", "#34c78d"),
    down: readCssToken("--cx-chart-down", "#ef6f6f"),
    volUp: readCssToken("--cx-chart-vol-up", "rgba(52,199,141,0.28)"),
    volDown: readCssToken("--cx-chart-vol-down", "rgba(239,111,111,0.28)"),
    crosshair: readCssToken("--cx-chart-crosshair", "rgba(176,190,207,0.45)"),
    accent: readCssToken("--cx-accent", "#5b9bf3"),
    accentContrast: readCssToken("--cx-accent-contrast", "#ffffff"),
    surface: readCssToken("--cx-bg-elevated", "#17202d"),
    text: readCssToken("--cx-text", "#e6edf6"),
    mono: readCssToken("--cx-font-mono", "ui-monospace, monospace"),
  }), [theme]);

  // Draw base candlesticks, grid, volume, overlay plots, named lower panes, marks, and last price
  useEffect(() => {
    const canvas = baseCanvasRef.current;
    if (!canvas || size.w <= 0 || size.h <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(size.w * dpr);
    canvas.height = Math.floor(size.h * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = colors.bg;
    ctx.fillRect(0, 0, size.w, size.h);
    if (!scale || !view.length) return;

    const yOf = (price: number) => PAD_T + ((scale.hi - price) / (scale.hi - scale.lo)) * priceH;
    const xOf = (index: number) => (index + 0.5) * barStep;

    ctx.font = `10.5px ${colors.mono}`;

    // Horizontal price grid & right axis ticks
    ctx.strokeStyle = colors.grid;
    ctx.lineWidth = 1;
    for (const tick of scale.ticks) {
      const yy = Math.round(yOf(tick)) + 0.5;
      if (yy > mainPlotH - 4) continue;
      ctx.beginPath();
      ctx.moveTo(0, yy);
      ctx.lineTo(plotW, yy);
      ctx.stroke();
      ctx.fillStyle = colors.axis;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(tick.toFixed(scale.decimals), plotW + 8, yy);
    }

    // Vertical time grid & bottom axis ticks (continuous across price and all chart-owned panes)
    for (const { index, label } of timeTicks) {
      const xx = Math.round(xOf(index)) + 0.5;
      ctx.strokeStyle = colors.grid;
      ctx.beginPath();
      ctx.moveTo(xx, 0);
      ctx.lineTo(xx, plotH);
      ctx.stroke();
      ctx.fillStyle = colors.axis;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(label, clamp(xx, 26, plotW - 26), plotH + 12);
    }

    // Axis & pane dividers
    ctx.strokeStyle = colors.border;
    ctx.beginPath();
    ctx.moveTo(plotW + 0.5, 0);
    ctx.lineTo(plotW + 0.5, plotH);
    ctx.moveTo(0, plotH + 0.5);
    ctx.lineTo(size.w, plotH + 0.5);
    for (const pane of subPanes) {
      ctx.moveTo(0, pane.top + 0.5);
      ctx.lineTo(size.w, pane.top + 0.5);
    }
    ctx.stroke();

    const bodyW = Math.max(1.5, barStep * 0.68);
    const halfBody = bodyW / 2;

    // Volume histogram
    if (hasVolume && scale.maxVol > 0) {
      for (let i = 0; i < view.length; i += 1) {
        const candle = view[i];
        const h = Math.max(1, (candle.volume / scale.maxVol) * (volH - 4));
        ctx.fillStyle = candle.close >= candle.open ? colors.volUp : colors.volDown;
        ctx.fillRect(xOf(i) - halfBody, mainPlotH - h, bodyW, h);
      }
    }

    // Candlesticks
    for (let i = 0; i < view.length; i += 1) {
      const candle = view[i];
      const cx = xOf(i);
      const up = candle.close >= candle.open;
      const color = up ? colors.up : colors.down;
      const yHigh = yOf(candle.high);
      const yLow = yOf(candle.low);
      const yOpen = yOf(candle.open);
      const yClose = yOf(candle.close);
      const top = Math.min(yOpen, yClose);
      const height = Math.max(1.2, Math.abs(yClose - yOpen));

      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(1, Math.min(2, barStep * 0.14));
      ctx.beginPath();
      ctx.moveTo(cx, yHigh);
      ctx.lineTo(cx, yLow);
      ctx.stroke();

      ctx.fillStyle = color;
      ctx.fillRect(cx - halfBody, top, bodyW, height);
    }

    // Overlay strategy plots (histograms first, then area/lines)
    const overlayPlots = resolvedPlots
      .filter((p) => p.settings.visible && p.placement === "overlay" && p.aligned.length > 0)
      .sort((a, b) => (a.renderType === "histogram" ? -1 : b.renderType === "histogram" ? 1 : 0));

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plotW, mainPlotH);
    ctx.clip();
    for (const plot of overlayPlots) {
      drawPlotSeries(ctx, plot, xOf, yOf, scale.lo, scale.hi, barStep);
    }
    ctx.restore();

    // Named chart-owned sub-panes below price
    for (const pane of subPanes) {
      const padTop = pane.top + 16;
      const innerH = Math.max(18, pane.height - 24);
      const yPane = (value: number) => padTop + ((pane.hi - value) / (pane.hi - pane.lo)) * innerH;

      // Subtle zero reference line when pane spans positive and negative values
      if (pane.lo < 0 && pane.hi > 0) {
        const zeroY = Math.round(yPane(0)) + 0.5;
        ctx.save();
        ctx.strokeStyle = colors.grid;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(0, zeroY);
        ctx.lineTo(plotW, zeroY);
        ctx.stroke();
        ctx.restore();
      }

      // Pane header label inside top-left of pane + high/low axis ticks
      ctx.fillStyle = colors.axis;
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillText(pane.id, 8, pane.top + 4);

      ctx.textBaseline = "middle";
      ctx.fillText(fmtPlotValue(pane.hi, 2), plotW + 8, padTop + 4);
      ctx.fillText(fmtPlotValue(pane.lo, 2), plotW + 8, padTop + innerH - 4);

      const sortedPanePlots = [...pane.plots].sort((a, b) =>
        (a.renderType === "histogram" ? -1 : b.renderType === "histogram" ? 1 : 0),
      );

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, pane.top + 1, plotW, pane.height - 2);
      ctx.clip();
      for (const plot of sortedPanePlots) {
        drawPlotSeries(ctx, plot, xOf, yPane, pane.lo, pane.hi, barStep);
      }
      ctx.restore();

      // Right-axis latest pill for the last visible series in the pane
      const latestPlot = sortedPanePlots[sortedPanePlots.length - 1];
      if (latestPlot && latestPlot.aligned.length) {
        const lastPt = latestPlot.aligned[latestPlot.aligned.length - 1];
        const py = clamp(yPane(lastPt.value), pane.top + 9, pane.top + pane.height - 9);
        ctx.fillStyle = latestPlot.settings.color;
        ctx.fillRect(plotW + 1, py - 8, AXIS_W - 2, 16);
        ctx.fillStyle = "#ffffff";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(fmtPlotValue(lastPt.value, 2), plotW + 7, py);
      }
    }

    // Strategy marks
    for (const { index, level } of placedMarks) {
      const cx = xOf(index);
      const cy = yOf(view[index].high) - 9 - level * 10;
      ctx.fillStyle = colors.accent;
      ctx.beginPath();
      ctx.moveTo(cx - 4, cy - 4);
      ctx.lineTo(cx + 4, cy - 4);
      ctx.lineTo(cx, cy + 3);
      ctx.closePath();
      ctx.fill();
    }

    // Right-axis price tags for visible overlay plot latest values
    for (const plot of overlayPlots) {
      const lastPt = plot.aligned[plot.aligned.length - 1];
      const py = yOf(lastPt.value);
      if (py >= PAD_T && py <= PAD_T + priceH) {
        ctx.fillStyle = plot.settings.color;
        ctx.fillRect(plotW + 1, py - 8, AXIS_W - 2, 16);
        ctx.fillStyle = "#ffffff";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(lastPt.value.toFixed(scale.label), plotW + 7, py);
      }
    }

    // Last price reference line & pill
    const last = candles[total - 1];
    if (last) {
      const lastY = yOf(last.close);
      if (lastY >= PAD_T && lastY <= PAD_T + priceH) {
        const lastColor = last.close >= last.open ? colors.up : colors.down;
        ctx.save();
        ctx.strokeStyle = lastColor;
        ctx.setLineDash([4, 4]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, lastY);
        ctx.lineTo(plotW, lastY);
        ctx.stroke();
        ctx.restore();

        ctx.fillStyle = lastColor;
        ctx.fillRect(plotW + 1, lastY - 9, AXIS_W - 2, 18);
        ctx.fillStyle = "#ffffff";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(last.close.toFixed(scale.label), plotW + 7, lastY);
      }
    }
  }, [size, scale, subPanes, view, timeTicks, placedMarks, resolvedPlots, hasVolume, volH, priceH, mainPlotH, barStep, plotW, plotH, candles, total, colors]);

  // Draw crosshair overlay cleanly on canvas (across price & named sub-panes)
  const drawOverlay = useCallback(() => {
    const canvas = overlayCanvasRef.current;
    if (!canvas || size.w <= 0 || size.h <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.floor(size.w * dpr) || canvas.height !== Math.floor(size.h * dpr)) {
      canvas.width = Math.floor(size.w * dpr);
      canvas.height = Math.floor(size.h * dpr);
    }
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, size.w, size.h);

    const h = hoverRef.current;
    if (!h || !scale || !view[h.index]) return;
    const candle = view[h.index];
    const cx = (h.index + 0.5) * barStep;

    const inPrice = h.y >= PAD_T && h.y <= PAD_T + priceH;
    const hoveredPane = subPanes.find((pane) => h.y >= pane.top && h.y <= pane.top + pane.height);

    ctx.save();
    ctx.strokeStyle = colors.crosshair;
    ctx.setLineDash([3, 3]);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx, 0);
    ctx.lineTo(cx, plotH);

    if (inPrice || hoveredPane) {
      ctx.moveTo(0, h.y);
      ctx.lineTo(plotW, h.y);
    }
    ctx.stroke();
    ctx.restore();

    ctx.font = `10.5px ${colors.mono}`;
    if (inPrice) {
      const crossPrice = scale.hi - ((h.y - PAD_T) / priceH) * (scale.hi - scale.lo);
      ctx.fillStyle = colors.surface;
      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = 1;
      ctx.fillRect(plotW + 1, h.y - 9, AXIS_W - 2, 18);
      ctx.strokeRect(plotW + 1.5, h.y - 8.5, AXIS_W - 3, 17);
      ctx.fillStyle = colors.text;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(crossPrice.toFixed(scale.label), plotW + 7, h.y);
    } else if (hoveredPane) {
      const padTop = hoveredPane.top + 16;
      const innerH = Math.max(18, hoveredPane.height - 24);
      const crossVal = hoveredPane.hi - ((h.y - padTop) / innerH) * (hoveredPane.hi - hoveredPane.lo);
      ctx.fillStyle = colors.surface;
      ctx.strokeStyle = colors.accent;
      ctx.lineWidth = 1;
      ctx.fillRect(plotW + 1, h.y - 9, AXIS_W - 2, 18);
      ctx.strokeRect(plotW + 1.5, h.y - 8.5, AXIS_W - 3, 17);
      ctx.fillStyle = colors.text;
      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillText(fmtPlotValue(crossVal, 2), plotW + 7, h.y);
    }

    const labelW = 108;
    const boxX = clamp(cx - labelW / 2, 2, Math.max(2, plotW - labelW - 2));
    ctx.fillStyle = colors.surface;
    ctx.strokeStyle = colors.accent;
    ctx.fillRect(boxX, plotH + 3, labelW, 18);
    ctx.strokeRect(boxX + 0.5, plotH + 3.5, labelW - 1, 17);
    ctx.fillStyle = colors.text;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(
      new Date(candle.time).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }),
      boxX + labelW / 2,
      plotH + 12,
    );
  }, [size, scale, subPanes, view, barStep, plotH, priceH, plotW, colors]);

  useEffect(() => {
    drawOverlay();
  }, [drawOverlay, hoverIndex]);

  useEffect(() => () => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
  }, []);

  const scheduleOverlay = (nextHover: { x: number; y: number; index: number } | null) => {
    hoverRef.current = nextHover;
    const nextIdx = nextHover ? nextHover.index : null;
    setHoverIndex((prev) => (prev === nextIdx ? prev : nextIdx));
    if (rafRef.current === null) {
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        drawOverlay();
      });
    }
  };

  const onPointerDown = (event: PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { x: event.clientX, shift };
    setDragging(true);
  };

  const onPointerMove = (event: PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    if (dragRef.current && barStep > 0) {
      const moved = Math.round((event.clientX - dragRef.current.x) / barStep);
      setOffset(clamp(dragRef.current.shift + moved, 0, maxShift));
    }
    if (view.length && px >= 0 && px <= plotW && py >= 0 && py <= plotH) {
      scheduleOverlay({ x: px, y: py, index: clamp(Math.floor(px / barStep), 0, view.length - 1) });
    } else {
      scheduleOverlay(null);
    }
  };

  const onPointerUp = (event: PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const zoomLimits: [number, number] = [Math.min(MIN_BARS, total), Math.max(total, 1)];
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const pan = Math.max(1, Math.round(count / 10));
    if (event.key === "ArrowLeft") setOffset(clamp(shift + pan, 0, maxShift));
    else if (event.key === "ArrowRight") setOffset(clamp(shift - pan, 0, maxShift));
    else if (event.key === "+" || event.key === "=") setBarsWanted(clamp(Math.floor(count / 1.25), ...zoomLimits));
    else if (event.key === "-") setBarsWanted(clamp(Math.ceil(count * 1.25), ...zoomLimits));
    else if (event.key === "End" || event.key === "0") setOffset(0);
    else return;
    event.preventDefault();
  };

  const resetView = () => {
    setBarsWanted(DEFAULT_BARS);
    setOffset(0);
  };

  const activeIndex = hoverIndex !== null && view[hoverIndex] ? hoverIndex : view.length - 1;
  const active = view[activeIndex];
  const previousClose = candles[start + activeIndex - 1]?.close;
  const base = active ? (previousClose ?? active.open) : 0;
  const change = active ? active.close - base : 0;
  const changePct = base ? (change / base) * 100 : 0;

  const streamAgeSec = lastUpdatedAt ? Math.max(0, Math.round((nowClock - lastUpdatedAt) / 1000)) : null;
  const feedBadge = streamStatus !== "connected"
    ? { label: streamStatus === "reconnecting" ? "Reconnecting" : "Stream offline", tone: streamStatus === "reconnecting" ? "warn" as const : "bad" as const }
    : total === 0
      ? { label: loading ? "Loading" : "Awaiting data", tone: "warn" as const }
      : streamAgeSec !== null && streamAgeSec > 20
        ? { label: `Stale · ${streamAgeSec}s`, tone: "warn" as const }
        : { label: "Live", tone: "good" as const };

  return (
    <div
      className="relative w-full h-full overflow-hidden outline-none select-none bg-[var(--cx-chart-bg)]"
      ref={hostRef}
      tabIndex={0}
      onKeyDown={onKeyDown}
      aria-label={`${title} candlestick chart. Scroll to zoom, drag to pan.`}
    >
      {loading && (
        <div className="absolute top-0 left-0 right-0 h-[3px] z-20 bg-[var(--cx-bg-elevated)] cx-shimmer-bar" aria-label="Loading market candles" />
      )}

      {total === 0 && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center p-6 text-center gap-2 pointer-events-none">
          {loading ? (
            <Loader2 size={24} className="text-[var(--cx-accent)] animate-spin" />
          ) : (
            <BarChart3 size={24} className="text-[var(--cx-text-muted)]" />
          )}
          <strong className="text-[14px] font-semibold text-[var(--cx-text)]">
            {loading ? "Syncing market candles…" : "Waiting for incoming candles"}
          </strong>
          <p className="max-w-[420px] text-[12px] text-[var(--cx-text-muted)] m-0">
            {streamStatus !== "connected"
              ? "WebSocket stream is disconnected. Reconnecting to restore live OHLC updates."
              : "Verified OHLC candles appear automatically as soon as the runtime telemetry snapshot or market feed supplies them."}
          </p>
        </div>
      )}

      <canvas
        ref={baseCanvasRef}
        className="absolute inset-0 w-full h-full block pointer-events-none"
      />
      <canvas
        ref={overlayCanvasRef}
        className={`absolute inset-0 w-full h-full block ${dragging ? "cursor-grabbing" : "cursor-crosshair"}`}
        role="img"
        aria-label={`${title} chart canvas`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => scheduleOverlay(null)}
      />

      {/* OHLC Legend, Active Plot Legend & Feed Health Overlay */}
      <div className="absolute top-2.5 left-3 right-28 z-10 grid gap-1.5 justify-items-start pointer-events-none">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex flex-wrap items-center gap-2 px-2.5 py-1 rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg-surface)]/90 backdrop-blur-xs text-[11.5px]">
            <strong className="text-[var(--cx-text)] font-semibold">{title}</strong>
            {marketSourceLabel && (
              <span className="text-[10.5px] font-mono text-[var(--cx-text-secondary)]" title={`Market data source: ${marketSourceLabel}`}>
                {marketSourceLabel}
              </span>
            )}
            <span className="text-[var(--cx-text-muted)] font-mono">{total ? `${total} bars` : "0 bars"}</span>
            <span className="cx-status-badge text-[10px]" data-tone={feedBadge.tone}>
              <Radio size={10} /> {feedBadge.label}
            </span>
          </div>

          {active && scale && (
            <div
              className={`inline-flex flex-wrap items-center gap-2.5 px-2.5 py-1 rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg-surface)]/90 backdrop-blur-xs text-[11px] font-mono ${
                active.close >= active.open ? "text-[var(--cx-good)]" : "text-[var(--cx-bad)]"
              }`}
            >
              <span><i className="not-italic text-[var(--cx-text-muted)] mr-0.5">O</i>{active.open.toFixed(scale.label)}</span>
              <span><i className="not-italic text-[var(--cx-text-muted)] mr-0.5">H</i>{active.high.toFixed(scale.label)}</span>
              <span><i className="not-italic text-[var(--cx-text-muted)] mr-0.5">L</i>{active.low.toFixed(scale.label)}</span>
              <span><i className="not-italic text-[var(--cx-text-muted)] mr-0.5">C</i>{active.close.toFixed(scale.label)}</span>
              <span>{change >= 0 ? "+" : ""}{change.toFixed(scale.label)} ({changePct >= 0 ? "+" : ""}{changePct.toFixed(2)}%)</span>
              {active.volume > 0 && (
                <span className="text-[var(--cx-text-secondary)]">
                  <i className="not-italic text-[var(--cx-text-muted)] mr-0.5">V</i>{formatCompact(active.volume)}
                </span>
              )}
            </div>
          )}

          {notice && (
            <span className="px-2 py-1 rounded-md border border-[var(--cx-warn)]/40 bg-[var(--cx-warn-soft)] text-[11px] text-[var(--cx-warn)]">
              {notice}
            </span>
          )}
        </div>

        {/* TradingView-style Indicator / Plot Legend directly on the chart */}
        {resolvedPlots.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 pointer-events-auto" aria-label="Chart plots">
            {resolvedPlots.map((plot) => {
              const hoveredPt = hoverIndex !== null
                ? plot.aligned.find((pt) => pt.index === hoverIndex)
                : plot.aligned[plot.aligned.length - 1];
              const displayValue = hoveredPt?.value ?? plot.latestValue;
              return (
                <div
                  key={plot.series.name}
                  className={`group inline-flex items-center gap-1.5 pl-2 pr-1 py-0.5 rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg-surface)]/90 backdrop-blur-xs text-[11px] transition-opacity ${
                    plot.settings.visible ? "opacity-100" : "opacity-60"
                  }`}
                >
                  <span
                    className="w-2.5 h-0.5 rounded-full shrink-0"
                    style={{ backgroundColor: plot.settings.color }}
                  />
                  <span className="font-medium text-[var(--cx-text)]">{plot.series.name}</span>
                  {plot.placement === "pane" && (
                    <span className="text-[9.5px] font-mono text-[var(--cx-text-muted)]">
                      [{plot.paneId}]
                    </span>
                  )}
                  <span
                    className="font-mono text-[11px]"
                    style={{ color: plot.settings.visible ? plot.settings.color : undefined }}
                  >
                    {!plot.settings.visible
                      ? "Hidden"
                      : displayValue !== null && Number.isFinite(displayValue)
                        ? fmtPlotValue(displayValue, scale?.label ?? 4)
                        : "—"}
                  </span>
                  {onTogglePlotVisibility && (
                    <button
                      type="button"
                      className="cx-icon-btn w-5 h-5"
                      onClick={() => onTogglePlotVisibility(plot.series.name)}
                      title={plot.settings.visible ? `Hide ${plot.series.name}` : `Show ${plot.series.name}`}
                      aria-label={plot.settings.visible ? `Hide ${plot.series.name}` : `Show ${plot.series.name}`}
                    >
                      {plot.settings.visible ? <Eye size={11} /> : <EyeOff size={11} />}
                    </button>
                  )}
                  {onOpenPlotSettings && (
                    <button
                      type="button"
                      className="cx-icon-btn w-5 h-5"
                      onClick={() => onOpenPlotSettings(plot.series.name)}
                      title={`${plot.series.name} settings`}
                      aria-label={`${plot.series.name} settings`}
                    >
                      <Settings2 size={11} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Hovered Candle Marks */}
        {hoverIndex !== null && placedMarks.some((m) => m.index === hoverIndex) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {placedMarks
              .filter((m) => m.index === hoverIndex)
              .map((m, idx) => (
                <span
                  key={`${m.mark.time}-${m.mark.name}-${idx}`}
                  className="px-2 py-0.5 rounded border border-[var(--cx-accent)]/40 bg-[var(--cx-bg-surface)]/95 text-[10.5px] text-[var(--cx-text)]"
                >
                  <strong className="text-[var(--cx-accent)] mr-1">{m.mark.name}</strong>
                  {m.mark.message}
                </span>
              ))}
          </div>
        )}
      </div>

      {/* Chart Zoom & Navigation Controls */}
      {total > 0 && (
        <div
          className="absolute top-2.5 z-10 flex items-center gap-1 p-1 rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg-surface)]/90 backdrop-blur-xs"
          style={{ right: AXIS_W + 8 }}
        >
          <button
            type="button"
            className="cx-icon-btn w-6 h-6"
            onClick={() => setBarsWanted(clamp(Math.ceil(count * 1.25), ...zoomLimits))}
            disabled={count >= total}
            title="Zoom out"
            aria-label="Zoom out"
          >
            <ZoomOut size={13} />
          </button>
          <button
            type="button"
            className="cx-icon-btn w-6 h-6"
            onClick={() => setBarsWanted(clamp(Math.floor(count / 1.25), ...zoomLimits))}
            disabled={count <= Math.min(MIN_BARS, total)}
            title="Zoom in"
            aria-label="Zoom in"
          >
            <ZoomIn size={13} />
          </button>
          {view.some((candle) => candle.volume > 0) && (
            <button
              type="button"
              className="cx-icon-btn w-6 h-6"
              onClick={() => setShowVolume((visible) => !visible)}
              title={showVolume ? "Hide volume" : "Show volume"}
              aria-label={showVolume ? "Hide volume" : "Show volume"}
            >
              {showVolume ? <Eye size={13} /> : <EyeOff size={13} />}
            </button>
          )}
          {shift > 0 && (
            <button
              type="button"
              className="cx-icon-btn w-6 h-6"
              onClick={() => setOffset(0)}
              title="Jump to latest candle"
              aria-label="Jump to latest candle"
            >
              <ChevronsRight size={13} />
            </button>
          )}
          <button
            type="button"
            className="cx-icon-btn w-6 h-6"
            onClick={resetView}
            title="Reset chart view"
            aria-label="Reset chart view"
          >
            <RotateCcw size={12} />
          </button>
        </div>
      )}
    </div>
  );
}

/** Tiny inline trend line for table rows. */
export function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) {
    return (
      <svg className="w-20 h-6 text-[var(--cx-text-muted)]" viewBox="0 0 84 24" aria-hidden="true">
        <line x1="0" y1="12" x2="84" y2="12" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2 2" />
      </svg>
    );
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const points = values
    .map((value, index) => `${(index / (values.length - 1)) * 84},${22 - ((value - min) / range) * 20}`)
    .join(" ");
  const up = values[values.length - 1] >= values[0];
  return (
    <svg
      className={`w-20 h-6 ${up ? "text-[var(--cx-good)]" : "text-[var(--cx-bad)]"}`}
      viewBox="0 0 84 24"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Filled line chart for equity curves. */
export function AreaLine({ values, digits = 2 }: { values: number[]; digits?: number }) {
  if (values.length < 2) return <p className="text-[12px] text-[var(--cx-text-muted)] m-0">Not enough points to draw a curve.</p>;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const coords = values.map((value, index) => `${(index / (values.length - 1)) * 100},${36 - ((value - min) / range) * 32}`);
  const up = values[values.length - 1] >= values[0];
  const format = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: digits });
  return (
    <div className={`relative h-28 rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg-sunken)] p-2 ${up ? "text-[var(--cx-good)]" : "text-[var(--cx-bad)]"}`}>
      <svg className="w-full h-full" viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label="Equity curve">
        <path fill="currentColor" fillOpacity="0.14" d={`M0,40 L${coords.join(" L")} L100,40 Z`} />
        <polyline points={coords.join(" ")} fill="none" stroke="currentColor" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
      </svg>
      <span className="absolute top-1.5 left-2 font-mono text-[10px] text-[var(--cx-text-muted)]">{format(max)}</span>
      <span className="absolute bottom-1.5 left-2 font-mono text-[10px] text-[var(--cx-text-muted)]">{format(min)}</span>
      <span className="absolute top-1.5 right-2 font-mono text-[10.5px] font-semibold text-current">{format(values[values.length - 1])}</span>
    </div>
  );
}
