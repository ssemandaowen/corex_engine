export const runtimeConfig = {
  apiBaseUrl: import.meta.env.VITE_API_URL || "",
};

export function getWebSocketUrl(): string {
  const configured = import.meta.env.VITE_WS_URL;
  if (configured) return configured;
  const target = new URL("/ws", window.location.href);
  target.protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  return target.toString();
}
