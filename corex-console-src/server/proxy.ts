import dotenv from "dotenv";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import type { Duplex } from "node:stream";

export function resolveCorexProxyTarget(mode: string = process.env.NODE_ENV || "development"): string {
  const isLoop = (value: string) =>
    /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0):3000\/?$/i.test(value.trim());

  const fromEnv = (process.env.COREX_PROXY_TARGET || "").trim();
  if (fromEnv && !isLoop(fromEnv)) return fromEnv;

  const candidates = [`.env.${mode}.local`, `.env.${mode}`, ".env.local", ".env"];
  for (const file of candidates) {
    const full = path.resolve(process.cwd(), file);
    if (!fs.existsSync(full)) continue;
    try {
      const parsed = dotenv.parse(fs.readFileSync(full));
      const candidate = (parsed.COREX_PROXY_TARGET || "").trim();
      if (candidate && !isLoop(candidate)) return candidate;
    } catch {
      // Ignore malformed env file
    }
  }
  return "";
}

function buildUpstreamHeaders(
  incomingHeaders: http.IncomingHttpHeaders,
  targetUrl: URL,
  isNgrok: boolean,
): http.OutgoingHttpHeaders {
  const out: http.OutgoingHttpHeaders = {};
  for (const [key, value] of Object.entries(incomingHeaders)) {
    if (value === undefined) continue;
    const lower = key.toLowerCase();
    if (lower === "host" || lower === "connection" || lower === "keep-alive" || lower === "transfer-encoding") {
      continue;
    }
    out[key] = value;
  }
  out.host = targetUrl.host;
  if (isNgrok) out["ngrok-skip-browser-warning"] = "true";
  return out;
}

export async function verifyUpstreamToken(
  proxyTarget: string,
  token: string,
): Promise<{ ok: true; user: unknown } | { ok: false; status: number }> {
  const targetUrl = new URL("/api/auth/me", proxyTarget);
  const isNgrok = /ngrok/i.test(targetUrl.hostname);

  const response = await fetch(targetUrl, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      ...(isNgrok ? { "ngrok-skip-browser-warning": "true" } : {}),
    },
    signal: AbortSignal.timeout(8_000),
  });

  if (!response.ok) {
    return { ok: false, status: response.status };
  }

  const body = (await response.json()) as { success?: boolean; payload?: unknown };
  if (!body?.success || !body.payload) {
    return { ok: false, status: 401 };
  }

  return { ok: true, user: body.payload };
}

export function forwardHttpProxy(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  proxyTarget: string,
) {
  const targetUrl = new URL(proxyTarget);
  const requestPath = (req as http.IncomingMessage & { originalUrl?: string }).originalUrl || req.url || "/";
  const upstreamUrl = new URL(requestPath, targetUrl);
  const client = upstreamUrl.protocol === "https:" ? https : http;
  const isNgrok = /ngrok/i.test(targetUrl.hostname);

  const headers = buildUpstreamHeaders(req.headers, targetUrl, isNgrok);
  const proxyReq = client.request(
    upstreamUrl,
    {
      method: req.method,
      headers,
      timeout: 30_000,
    },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode ?? 502, proxyRes.headers);
      proxyRes.pipe(res);
    },
  );

  proxyReq.on("timeout", () => {
    proxyReq.destroy(new Error("Upstream request timed out"));
  });

  proxyReq.on("error", () => {
    if (!res.headersSent) {
      res.writeHead(502, { "Content-Type": "application/json" });
      res.end(JSON.stringify({
        success: false,
        code: "UPSTREAM_UNAVAILABLE",
        message: "CoreX backend could not be reached through the configured proxy target.",
      }));
    } else {
      res.end();
    }
  });

  req.pipe(proxyReq);
}

export function forwardWebSocketProxy(
  req: http.IncomingMessage,
  clientSocket: Duplex,
  head: Buffer,
  proxyTarget: string,
) {
  const targetUrl = new URL(proxyTarget);
  const upstreamUrl = new URL(req.url || "/ws", targetUrl);
  const client = upstreamUrl.protocol === "https:" ? https : http;
  const isNgrok = /ngrok/i.test(targetUrl.hostname);

  const headers: http.OutgoingHttpHeaders = {};
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    if (key.toLowerCase() === "host") continue;
    headers[key] = value;
  }
  headers.host = targetUrl.host;
  if (isNgrok) headers["ngrok-skip-browser-warning"] = "true";

  const proxyReq = client.request(upstreamUrl, {
    method: "GET",
    headers,
  });

  proxyReq.on("upgrade", (proxyRes, proxySocket, proxyHead) => {
    const statusLine = `HTTP/${proxyRes.httpVersion} ${proxyRes.statusCode ?? 101} ${proxyRes.statusMessage || "Switching Protocols"}\r\n`;
    let rawHeaders = "";
    for (let i = 0; i < proxyRes.rawHeaders.length; i += 2) {
      rawHeaders += `${proxyRes.rawHeaders[i]}: ${proxyRes.rawHeaders[i + 1]}\r\n`;
    }
    clientSocket.write(`${statusLine}${rawHeaders}\r\n`);
    if (proxyHead.length > 0) clientSocket.write(proxyHead);
    if (head.length > 0) proxySocket.write(head);

    proxySocket.pipe(clientSocket);
    clientSocket.pipe(proxySocket);

    proxySocket.on("error", () => clientSocket.destroy());
    clientSocket.on("error", () => proxySocket.destroy());
  });

  proxyReq.on("response", (proxyRes) => {
    clientSocket.write(`HTTP/1.1 ${proxyRes.statusCode ?? 502} ${proxyRes.statusMessage || "Bad Gateway"}\r\n\r\n`);
    proxyRes.pipe(clientSocket);
  });

  proxyReq.on("error", () => {
    clientSocket.destroy();
  });

  proxyReq.end();
}
