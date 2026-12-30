import express, { type Request, type Response } from "express";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  formatClearRememberCookie,
  formatRememberCookie,
  isTrustedSameOriginRequest,
  parseCookieHeader,
  REMEMBER_COOKIE_MAX_AGE_SECONDS,
  REMEMBER_COOKIE_NAME,
  sealRememberedSession,
  unsealRememberedSession,
} from "./server/sessionCookie.ts";
import {
  forwardHttpProxy,
  forwardWebSocketProxy,
  resolveCorexProxyTarget,
  verifyUpstreamToken,
} from "./server/proxy.ts";

export interface CorexServerOptions {
  proxyTarget?: string;
  sessionSecret?: string;
}

function getBearerToken(req: Request): string | null {
  const header = req.header("authorization") || "";
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match?.[1]?.trim() || null;
}

function assertSameOriginCsrf(req: Request, res: Response): boolean {
  const ok = isTrustedSameOriginRequest({
    origin: req.header("origin"),
    referer: req.header("referer"),
    host: req.header("host"),
    xForwardedHost: req.header("x-forwarded-host"),
    xRequestedWith: req.header("x-requested-with"),
  });
  if (!ok) {
    res.status(403).json({
      success: false,
      code: "FORBIDDEN_ORIGIN",
      message: "Session request failed origin verification.",
    });
    return false;
  }
  return true;
}

export function createSessionRouter(options: CorexServerOptions = {}) {
  const router = express.Router();
  const resolveTarget = () => options.proxyTarget ?? resolveCorexProxyTarget();

  router.post("/remember", async (req, res) => {
    if (!assertSameOriginCsrf(req, res)) return;

    const token = getBearerToken(req);
    if (!token) {
      res.status(401).json({ success: false, message: "Missing bearer session token." });
      return;
    }

    const proxyTarget = resolveTarget();
    if (!proxyTarget) {
      res.status(503).json({
        success: false,
        code: "UPSTREAM_UNCONFIGURED",
        message: "CoreX backend proxy target is not configured.",
      });
      return;
    }

    try {
      const verified = await verifyUpstreamToken(proxyTarget, token);
      if (!verified.ok) {
        res.setHeader("Set-Cookie", formatClearRememberCookie());
        res.status(401).json({ success: false, message: "Session could not be verified." });
        return;
      }

      const sealed = sealRememberedSession(
        { token, exp: Date.now() + REMEMBER_COOKIE_MAX_AGE_SECONDS * 1000 },
        options.sessionSecret,
      );
      res.setHeader("Set-Cookie", formatRememberCookie(sealed, REMEMBER_COOKIE_MAX_AGE_SECONDS));
      res.json({ success: true, payload: { persisted: true } });
    } catch {
      res.status(502).json({
        success: false,
        code: "UPSTREAM_UNAVAILABLE",
        message: "Unable to verify session with CoreX backend.",
      });
    }
  });

  router.post("/restore", async (req, res) => {
    if (!assertSameOriginCsrf(req, res)) return;

    const cookies = parseCookieHeader(req.header("cookie"));
    const unsealed = unsealRememberedSession(cookies[REMEMBER_COOKIE_NAME], options.sessionSecret);
    if (!unsealed) {
      if (cookies[REMEMBER_COOKIE_NAME]) {
        res.setHeader("Set-Cookie", formatClearRememberCookie());
      }
      res.status(200).json({ success: false, message: "No active remembered session." });
      return;
    }

    const proxyTarget = resolveTarget();
    if (!proxyTarget) {
      res.status(503).json({
        success: false,
        code: "UPSTREAM_UNCONFIGURED",
        message: "CoreX backend proxy target is not configured.",
      });
      return;
    }

    try {
      const verified = await verifyUpstreamToken(proxyTarget, unsealed.token);
      if (!verified.ok) {
        res.setHeader("Set-Cookie", formatClearRememberCookie());
        res.status(200).json({ success: false, message: "Remembered session is no longer valid." });
        return;
      }

      const refreshedCookie = sealRememberedSession(
        { token: unsealed.token, exp: Date.now() + REMEMBER_COOKIE_MAX_AGE_SECONDS * 1000 },
        options.sessionSecret,
      );
      res.setHeader("Set-Cookie", formatRememberCookie(refreshedCookie, REMEMBER_COOKIE_MAX_AGE_SECONDS));
      res.json({
        success: true,
        payload: {
          token: unsealed.token,
          user: verified.user,
        },
      });
    } catch {
      res.status(502).json({
        success: false,
        code: "UPSTREAM_UNAVAILABLE",
        message: "CoreX backend is temporarily unreachable while verifying session.",
      });
    }
  });

  router.post("/forget", (req, res) => {
    if (!assertSameOriginCsrf(req, res)) return;
    res.setHeader("Set-Cookie", formatClearRememberCookie());
    res.json({ success: true, payload: { cleared: true } });
  });

  return router;
}

export function createCorexApp(options: CorexServerOptions = {}) {
  const app = express();
  app.set("trust proxy", true);
  app.disable("x-powered-by");

  app.use("/api/session", express.json({ limit: "16kb" }), createSessionRouter(options));

  app.use("/api", (req, res) => {
    const proxyTarget = options.proxyTarget ?? resolveCorexProxyTarget();
    if (!proxyTarget) {
      res.status(502).json({
        success: false,
        code: "UPSTREAM_UNCONFIGURED",
        message: "CoreX backend proxy target is not configured (COREX_PROXY_TARGET).",
      });
      return;
    }
    forwardHttpProxy(req, res, proxyTarget);
  });

  return app;
}

async function startServer() {
  const app = createCorexApp();
  const isDev = process.argv.includes("--dev") || process.env.NODE_ENV !== "production";
  const distDir = path.resolve(process.cwd(), "dist");

  if (isDev) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== "true",
        watch: process.env.DISABLE_HMR === "true" ? null : undefined,
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distDir, { index: false }));
    app.get("*", (_req, res) => {
      const indexFile = path.join(distDir, "index.html");
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
        return;
      }
      res.status(404).send("Build artifacts not found. Run npm run build first.");
    });
  }

  const httpServer = http.createServer(app);
  httpServer.on("upgrade", (req, socket, head) => {
    const proxyTarget = resolveCorexProxyTarget();
    if (req.url?.startsWith("/ws") && proxyTarget) {
      forwardWebSocketProxy(req, socket, head, proxyTarget);
      return;
    }
    socket.destroy();
  });

  const port = Number(process.env.PORT || 3000);
  httpServer.listen(port, "0.0.0.0", () => {
    console.log(`CoreX Console server listening on http://0.0.0.0:${port}`);
  });
}

const isMainModule =
  typeof process.argv[1] === "string"
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  void startServer();
}
