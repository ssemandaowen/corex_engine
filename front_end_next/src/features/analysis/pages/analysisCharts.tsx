import { useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent, PointerEvent } from "react";
import { BarChart3, ChevronsRight, Eye, EyeOff, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";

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

const AXIS_W = 68;
const TIME_H = 24;
const PAD_T = 10;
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

/**
 * Candlestick chart with a right-hand price axis, bottom time axis, volume pane,
 * crosshair, OHLC legend, last-price tag and strategy marks.
 * Wheel = zoom, drag = pan, arrow keys / +/- / End also work once focused.
 */
export function PriceChart({ candles, marks, title, loading, notice }: {
  candles: Candle[];
  marks: ChartMark[];
  title: string;
  loading?: boolean;
  notice?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ x: number; shift: number } | null>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [barsWanted, setBarsWanted] = useState(DEFAULT_BARS);
  const [offset, setOffset] = useState(0);
  const [hover, setHover] = useState<{ x: number; y: number; index: number } | null>(null);
  const [dragging, setDragging] = useState(false);
  const [showVolume, setShowVolume] = useState(true);

  const total = candles.length;
  const count = Math.max(1, Math.min(barsWanted, total));
  const maxShift = Math.max(0, total - count);
  const shift = Math.min(offset, maxShift);
  const end = total - shift;
  const start = Math.max(0, end - count);
  const view = useMemo(() => candles.slice(start, end), [candles, start, end]);

  const live = useRef({ count: 1, total: 0 });
  live.current = { count, total };

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      setSize({ w: Math.floor(entry.contentRect.width), h: Math.floor(entry.contentRect.height) });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const { count: current, total: length } = live.current;
      if (length < 2) return;
      const next = event.deltaY > 0 ? Math.ceil(current * 1.12) : Math.floor(current / 1.12);
      setBarsWanted(clamp(next, Math.min(MIN_BARS, length), length));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  const plotW = Math.max(0, size.w - AXIS_W);
  const plotH = Math.max(0, size.h - TIME_H);
  const hasVolume = showVolume && view.some((candle) => candle.volume > 0);
  const volH = hasVolume ? Math.round(plotH * 0.16) : 0;
  const priceH = plotH - PAD_T - volH;
  const barStep = plotW / (count + 3);

  const scale = useMemo(() => {
    if (!view.length || priceH < 40 || plotW < 40) return null;
    let lo = Infinity;
    let hi = -Infinity;
    let maxVol = 0;
    for (const candle of view) {
      lo = Math.min(lo, candle.low);
      hi = Math.max(hi, candle.high);
      maxVol = Math.max(maxVol, candle.volume);
    }
    const pad = ((hi - lo) || Math.abs(hi) * 0.002 || 1) * 0.08;
    lo -= pad;
    hi += pad;
    const step = niceStep((hi - lo) / Math.max(3, Math.floor(priceH / 56)));
    const ticks: number[] = [];
    for (let value = Math.ceil(lo / step) * step; value <= hi; value += step) ticks.push(value);
    const decimals = decimalsFor(step);
    return { lo, hi, ticks, decimals, label: clamp(decimals + 1, 2, 6), maxVol };
  }, [view, priceH, plotW]);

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

  const y = (price: number) => (scale ? PAD_T + ((scale.hi - price) / (scale.hi - scale.lo)) * priceH : 0);
  const x = (index: number) => (index + 0.5) * barStep;

  const hoverCandle = hover ? view[hover.index] : undefined;
  const activeIndex = hover && hoverCandle ? hover.index : view.length - 1;
  const active = view[activeIndex];
  const previousClose = candles[start + activeIndex - 1]?.close;
  const base = active ? (previousClose ?? active.open) : 0;
  const change = active ? active.close - base : 0;
  const changePct = base ? (change / base) * 100 : 0;
  const last = candles[total - 1];

  const point = (event: PointerEvent<SVGSVGElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  };

  const onPointerDown = (event: PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { x: event.clientX, shift };
    setDragging(true);
  };

  const onPointerMove = (event: PointerEvent<SVGSVGElement>) => {
    const p = point(event);
    if (dragRef.current && barStep > 0) {
      const moved = Math.round((event.clientX - dragRef.current.x) / barStep);
      setOffset(clamp(dragRef.current.shift + moved, 0, maxShift));
    }
    if (view.length && p.x >= 0 && p.x <= plotW && p.y >= 0 && p.y <= plotH) {
      setHover({ x: p.x, y: p.y, index: clamp(Math.floor(p.x / barStep), 0, view.length - 1) });
    } else {
      setHover(null);
    }
  };

  const onPointerUp = (event: PointerEvent<SVGSVGElement>) => {
    dragRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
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

  const crossInPrice = hover && scale && hover.y >= PAD_T && hover.y <= PAD_T + priceH;
  const crossPrice = crossInPrice && scale ? scale.hi - ((hover.y - PAD_T) / priceH) * (scale.hi - scale.lo) : null;
  const lastY = last && scale ? y(last.close) : null;
  const lastVisible = lastY !== null && lastY >= PAD_T && lastY <= PAD_T + priceH;
  const lastUp = last ? last.close >= last.open : true;

  return (
    <div className="pc" ref={hostRef} tabIndex={0} onKeyDown={onKeyDown} aria-label={`${title} candlestick chart. Scroll to zoom, drag to pan.`}>
      {total === 0 && (
        <div className="analysis-empty">
          <BarChart3 size={22} />
          <strong>{loading ? "Loading candles…" : "Waiting for market candles"}</strong>
          <p>Verified OHLC candles appear here when the runtime telemetry endpoint or market WebSocket supplies them. Nothing is simulated.</p>
        </div>
      )}

      {scale && (
        <svg
          className={`pc-svg ${dragging ? "dragging" : ""}`}
          width={size.w}
          height={size.h}
          role="img"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onPointerLeave={() => setHover(null)}
        >
          {scale.ticks.map((tick) => (
            <g key={tick}>
              <line className="pc-grid" x1={0} x2={plotW} y1={y(tick)} y2={y(tick)} />
              <text className="pc-axis-text" x={plotW + 8} y={y(tick) + 3.5}>{tick.toFixed(scale.decimals)}</text>
            </g>
          ))}
          {timeTicks.map(({ index, label }) => {
            const cx = x(index);
            return (
              <g key={index}>
                <line className="pc-grid" x1={cx} x2={cx} y1={0} y2={plotH} />
                <text className="pc-axis-text" textAnchor="middle" x={clamp(cx, 24, plotW - 24)} y={plotH + 16}>{label}</text>
              </g>
            );
          })}
          <line className="pc-axis-line" x1={plotW} x2={plotW} y1={0} y2={plotH} />
          <line className="pc-axis-line" x1={0} x2={plotW + AXIS_W} y1={plotH} y2={plotH} />

          {hasVolume && scale.maxVol > 0 && view.map((candle, index) => {
            const h = Math.max(1, (candle.volume / scale.maxVol) * (volH - 4));
            return (
              <rect
                key={`v${candle.time}`}
                className={`pc-vol ${candle.close >= candle.open ? "up" : "down"}`}
                x={x(index) - Math.max(1, barStep * 0.34)}
                y={plotH - h}
                width={Math.max(1.5, barStep * 0.68)}
                height={h}
              />
            );
          })}

          {view.map((candle, index) => {
            const cx = x(index);
            const top = y(Math.max(candle.open, candle.close));
            const bottom = y(Math.min(candle.open, candle.close));
            return (
              <g key={candle.time} className={`pc-candle ${candle.close >= candle.open ? "up" : "down"}`}>
                <line x1={cx} x2={cx} y1={y(candle.high)} y2={y(candle.low)} />
                <rect x={cx - Math.max(1, barStep * 0.34)} y={top} width={Math.max(1.5, barStep * 0.68)} height={Math.max(1, bottom - top)} />
              </g>
            );
          })}

          {placedMarks.map(({ index, level, mark }, i) => {
            const cx = x(index);
            const cy = y(view[index].high) - 9 - level * 10;
            return (
              <g key={`${mark.time}-${i}`} className="pc-mark">
                <title>{`${mark.name}${mark.message ? `: ${mark.message}` : ""}`}</title>
                <polygon points={`${cx - 4},${cy - 4} ${cx + 4},${cy - 4} ${cx},${cy + 3}`} />
              </g>
            );
          })}

          {last && lastVisible && lastY !== null && (
            <g className={`pc-last ${lastUp ? "up" : "down"}`}>
              <line x1={0} x2={plotW} y1={lastY} y2={lastY} />
              <rect x={plotW} y={lastY - 9} width={AXIS_W} height={18} />
              <text x={plotW + 8} y={lastY + 3.5}>{last.close.toFixed(scale.label)}</text>
            </g>
          )}

          {hover && hoverCandle && (
            <g className="pc-cross">
              <line x1={x(hover.index)} x2={x(hover.index)} y1={0} y2={plotH} />
              {crossPrice !== null && (
                <>
                  <line x1={0} x2={plotW} y1={hover.y} y2={hover.y} />
                  <rect x={plotW} y={hover.y - 9} width={AXIS_W} height={18} />
                  <text x={plotW + 8} y={hover.y + 3.5}>{crossPrice.toFixed(scale.label)}</text>
                </>
              )}
              <rect x={clamp(x(hover.index) - 52, 0, plotW - 104)} y={plotH + 3} width={104} height={18} />
              <text textAnchor="middle" x={clamp(x(hover.index), 52, plotW - 52)} y={plotH + 16}>
                {new Date(hoverCandle.time).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
              </text>
            </g>
          )}
        </svg>
      )}

      <div className="pc-legend">
        <div className="pc-legend-title"><strong>{title}</strong><span>{total ? `${total} candles` : ""}</span></div>
        {active && scale && (
          <div className={`pc-legend-values ${active.close >= active.open ? "pc-pos" : "pc-neg"}`}>
            <span><i>O</i> {active.open.toFixed(scale.label)}</span>
            <span><i>H</i> {active.high.toFixed(scale.label)}</span>
            <span><i>L</i> {active.low.toFixed(scale.label)}</span>
            <span><i>C</i> {active.close.toFixed(scale.label)}</span>
            <span>{change >= 0 ? "+" : ""}{change.toFixed(scale.label)} ({changePct >= 0 ? "+" : ""}{changePct.toFixed(2)}%)</span>
            {active.volume > 0 && <span className="pc-vol-label"><i>Vol</i> {formatCompact(active.volume)}</span>}
          </div>
        )}
        {notice && <div className="pc-notice">{notice}</div>}
      </div>

      {total > 0 && (
        <div className="pc-tools" style={{ right: AXIS_W + 8 }}>
          <button type="button" onClick={() => setBarsWanted(clamp(Math.ceil(count * 1.25), ...zoomLimits))} disabled={count >= total} title="Zoom out" aria-label="Zoom out"><ZoomOut size={14} /></button>
          <button type="button" onClick={() => setBarsWanted(clamp(Math.floor(count / 1.25), ...zoomLimits))} disabled={count <= Math.min(MIN_BARS, total)} title="Zoom in" aria-label="Zoom in"><ZoomIn size={14} /></button>
          {view.some((candle) => candle.volume > 0) && <button type="button" onClick={() => setShowVolume((visible) => !visible)} title={showVolume ? "Hide volume" : "Show volume"} aria-label={showVolume ? "Hide volume" : "Show volume"}>{showVolume ? <Eye size={13} /> : <EyeOff size={13} />}</button>}
          {shift > 0 && <button type="button" onClick={() => setOffset(0)} title="Go to latest candle" aria-label="Go to latest candle"><ChevronsRight size={14} /></button>
          }
          <button type="button" onClick={resetView} title="Reset chart view" aria-label="Reset chart view"><RotateCcw size={13} /></button>
        </div>
      )}
    </div>
  );
}

/** Tiny inline trend line for table rows. */
export function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) {
    return <svg className="analysis-spark flat" viewBox="0 0 84 24" aria-hidden="true"><line x1="0" y1="12" x2="84" y2="12" /></svg>;
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const points = values.map((value, index) => `${(index / (values.length - 1)) * 84},${22 - ((value - min) / range) * 20}`).join(" ");
  const up = values[values.length - 1] >= values[0];
  return (
    <svg className={`analysis-spark ${up ? "up" : "down"}`} viewBox="0 0 84 24" preserveAspectRatio="none" aria-hidden="true">
      <polyline points={points} />
    </svg>
  );
}

/** Filled line chart that stretches to its container (equity curves). */
export function AreaLine({ values, digits = 2 }: { values: number[]; digits?: number }) {
  if (values.length < 2) return <p className="analysis-note">Not enough points to draw a curve.</p>;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const coords = values.map((value, index) => `${(index / (values.length - 1)) * 100},${36 - ((value - min) / range) * 32}`);
  const up = values[values.length - 1] >= values[0];
  const format = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: digits });
  return (
    <div className={`analysis-area ${up ? "up" : "down"}`}>
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label="Equity curve">
        <path className="fill" d={`M0,40 L${coords.join(" L")} L100,40 Z`} />
        <polyline points={coords.join(" ")} />
      </svg>
      <span className="hi">{format(max)}</span>
      <span className="lo">{format(min)}</span>
      <span className="end">{format(values[values.length - 1])}</span>
    </div>
  );
}
