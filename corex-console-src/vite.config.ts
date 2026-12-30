import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import dotenv from "dotenv";
import fs from "fs";
import http from "node:http";
import https from "node:https";
import path from "path";
import { defineConfig, loadEnv } from "vite";

function resolveProxyTarget(mode: string, env: Record<string, string>): string {
  const isServingOn3000 = process.argv.some((arg) => arg === "3000" || arg === "--port=3000")
    || process.env.DEFAULT_APP_PORT === "3000";
  const isLoop = (value: string) =>
    isServingOn3000 && /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0):3000\/?$/i.test(value.trim());

  const fromEnv = (env.COREX_PROXY_TARGET || "").trim();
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

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const proxyTarget = resolveProxyTarget(mode, env);
  const isNgrok = /ngrok/i.test(proxyTarget);
  const proxyAgent = /^https/i.test(proxyTarget) ? https.globalAgent : http.globalAgent;

  return {
    plugins: [
      react(),
      tailwindcss(),
      {
        name: "copy-unbundled-src-assets",
        apply: "build",
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = path.resolve(__dirname, "dist");
          const srcAssets = path.resolve(__dirname, "src/assets");
          const distAssets = path.resolve(distDir, "src/assets");
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
        },
      },
    ],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "."),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== "true",
      watch: process.env.DISABLE_HMR === "true" ? null : {},
      ...(proxyTarget
        ? {
            proxy: {
              "/api": {
                target: proxyTarget,
                changeOrigin: true,
                secure: true,
                agent: proxyAgent,
                ...(isNgrok ? { headers: { "ngrok-skip-browser-warning": "true" } } : {}),
              },
              "/ws": {
                target: proxyTarget.replace(/^http/i, "ws"),
                changeOrigin: true,
                secure: true,
                ws: true,
                agent: proxyAgent,
                ...(isNgrok ? { headers: { "ngrok-skip-browser-warning": "true" } } : {}),
              },
            },
          }
        : {}),
    },
    build: {
      sourcemap: true,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes("/node_modules/@monaco-editor/react/")) return "monaco-react";
            if (id.includes("/node_modules/monaco-editor/")) return "monaco-editor";
            return undefined;
          },
        },
      },
    },
  };
});
