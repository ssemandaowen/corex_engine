export interface SignalQuality {
  bars: 0 | 1 | 2 | 3 | 4;
  tone: "good" | "warn" | "bad";
  label: string;
  detail: string;
}

export function computeSignalQuality(params: {
  status: string;
  connectedAt: number | null;
  lastMessageAt: number | null;
  latencyMs: number | null;
  frameLagMs: number;
  now: number;
}): SignalQuality {
  const { status, connectedAt, lastMessageAt, latencyMs, frameLagMs, now } = params;

  if (status === "offline") {
    return { bars: 0, tone: "bad", label: "Offline", detail: "WebSocket disconnected" };
  }
  if (status === "connecting" || status === "reconnecting") {
    return {
      bars: 1,
      tone: "warn",
      label: status === "reconnecting" ? "Reconnecting" : "Connecting",
      detail: "Establishing realtime stream",
    };
  }

  const silenceMs = lastMessageAt
    ? Math.max(0, now - lastMessageAt)
    : connectedAt
      ? Math.max(0, now - connectedAt)
      : 0;

  if (silenceMs > 35_000) {
    return {
      bars: 1,
      tone: "bad",
      label: "Stalled",
      detail: `No WebSocket response for ${Math.round(silenceMs / 1000)}s`,
    };
  }

  if (silenceMs > 18_000 || (latencyMs !== null && latencyMs > 600) || frameLagMs > 280) {
    const reasons: string[] = [];
    if (silenceMs > 18_000) reasons.push(`idle ${Math.round(silenceMs / 1000)}s`);
    if (latencyMs !== null && latencyMs > 600) reasons.push(`${Math.round(latencyMs)}ms latency`);
    if (frameLagMs > 280) reasons.push(`UI lag ${Math.round(frameLagMs)}ms`);
    return {
      bars: 2,
      tone: "warn",
      label: "Degraded",
      detail: `Connected (${reasons.join(", ")})`,
    };
  }

  if (silenceMs > 9_000 || (latencyMs !== null && latencyMs > 200) || frameLagMs > 120) {
    const parts: string[] = [];
    if (latencyMs !== null) parts.push(`${Math.round(latencyMs)}ms`);
    if (lastMessageAt) parts.push(`event ${Math.round(silenceMs / 1000)}s ago`);
    return {
      bars: 3,
      tone: "good",
      label: "Fair",
      detail: parts.length ? `Connected · ${parts.join(" · ")}` : "Connected",
    };
  }

  const parts: string[] = [];
  if (latencyMs !== null) parts.push(`${Math.round(latencyMs)}ms`);
  if (lastMessageAt) parts.push(`last frame ${Math.round(silenceMs / 1000)}s ago`);
  return {
    bars: 4,
    tone: "good",
    label: "Strong",
    detail: parts.length ? `Connected · ${parts.join(" · ")}` : "Connected · Live stream active",
  };
}
