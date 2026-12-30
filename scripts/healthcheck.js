"use strict";

const port = Number(process.env.PORT || 3000);
const url = process.env.COREX_HEALTH_URL || `http://127.0.0.1:${port}/healthz`;
const timeoutMs = Math.max(500, Number(process.env.COREX_HEALTH_TIMEOUT_MS || 3000));
const startupWindowMs = Math.max(timeoutMs, Number(process.env.COREX_HEALTH_STARTUP_WINDOW_MS || 60_000));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function check() {
    const deadline = Date.now() + startupWindowMs;
    let lastError = "health endpoint did not become ready";

    while (Date.now() < deadline) {
        try {
            const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const body = await response.json();
            if (body?.payload?.status !== "ok") throw new Error("unexpected health response");
            process.stdout.write(`CoreX healthy: ${url}\n`);
            return;
        } catch (error) {
            lastError = error?.message || String(error);
            await sleep(1000);
        }
    }

    process.stderr.write(`CoreX health check failed: ${lastError}\n`);
    process.exitCode = 1;
}

check().catch((error) => {
    process.stderr.write(`CoreX health check failed: ${error?.message || error}\n`);
    process.exitCode = 1;
});
