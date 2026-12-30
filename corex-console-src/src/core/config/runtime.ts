function normalizeOrigin(raw: string | null | undefined): string {
  const trimmed = String(raw || "").trim();
  if (!trimmed) return "";
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "";
    return parsed.origin;
  } catch {
    return "";
  }
}

export function getApiBaseUrl(): string {
  const envUrl = typeof import.meta !== "undefined" && import.meta.env ? import.meta.env.VITE_API_URL : "";
  return normalizeOrigin(envUrl) || "";
}

export const runtimeConfig = {
  get apiBaseUrl(): string {
    return getApiBaseUrl();
  },
};

export function getWebSocketUrl(): string {
  const configuredWs = typeof import.meta !== "undefined" && import.meta.env ? import.meta.env.VITE_WS_URL : "";
  if (configuredWs) return configuredWs;

  const envApi = typeof import.meta !== "undefined" && import.meta.env ? import.meta.env.VITE_API_URL : "";
  const normalizedEnvApi = normalizeOrigin(envApi);
  if (normalizedEnvApi) {
    const target = new URL("/ws", normalizedEnvApi);
    target.protocol = target.protocol === "https:" ? "wss:" : "ws:";
    return target.toString();
  }

  const target = new URL("/ws", window.location.href);
  target.protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return target.toString();
}
