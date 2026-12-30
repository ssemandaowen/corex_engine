import { useEffect, useState } from "react";
import { useRealtimeState } from "../realtime/state";
import { computeSignalQuality, type SignalQuality } from "./signalQuality";

export { computeSignalQuality, type SignalQuality };

/**
 * 4-bar signal meter that reflects WebSocket responsiveness, latency,
 * data freshness, and frontend UI-thread lag in real time.
 */
export function NetworkSignal() {
  const status = useRealtimeState((state) => state.status);
  const connectedAt = useRealtimeState((state) => state.connectedAt);
  const lastMessageAt = useRealtimeState((state) => state.lastMessageAt);
  const latencyMs = useRealtimeState((state) => state.latencyMs);
  const frameLagMs = useRealtimeState((state) => state.frameLagMs);
  const recordFrameLag = useRealtimeState((state) => state.recordFrameLag);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let lastTick = performance.now();
    const timer = window.setInterval(() => {
      const current = performance.now();
      const drift = Math.max(0, current - lastTick - 2000);
      lastTick = current;
      recordFrameLag(Math.round(drift));
      setNow(Date.now());
    }, 2000);
    return () => window.clearInterval(timer);
  }, [recordFrameLag]);

  const quality = computeSignalQuality({ status, connectedAt, lastMessageAt, latencyMs, frameLagMs, now });
  const colorClass = quality.tone === "good"
    ? "text-[var(--cx-good)]"
    : quality.tone === "warn"
      ? "text-[var(--cx-warn)]"
      : "text-[var(--cx-bad)]";

  return (
    <div
      className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-md border border-[var(--cx-border)] bg-[var(--cx-bg-elevated)] ${colorClass}`}
      role="img"
      aria-label={`${quality.label}: ${quality.detail}`}
      title={`${quality.label} — ${quality.detail}`}
    >
      <svg width="16" height="14" viewBox="0 0 16 14" aria-hidden="true" className="shrink-0">
        {[1, 2, 3, 4].map((bar) => {
          const height = bar * 2.8 + 1.2;
          const x = (bar - 1) * 4 + 0.5;
          const y = 13 - height;
          const active = quality.bars >= bar;
          return (
            <rect
              key={bar}
              x={x}
              y={y}
              width="2.6"
              height={height}
              rx="0.8"
              fill="currentColor"
              opacity={active ? 1 : 0.22}
            />
          );
        })}
        {quality.bars === 0 && (
          <line x1="1" y1="12.5" x2="15" y2="1.5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
        )}
      </svg>
      <span className="hidden md:inline text-[11px] font-medium whitespace-nowrap">{quality.label}</span>
    </div>
  );
}
