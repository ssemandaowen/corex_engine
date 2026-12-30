"use strict";
// 1. Register aliases first
require("module-alias/register");

// 2. Load environment variables (quiet suppresses dotenv startup tips)
require("dotenv").config({ quiet: true });
const { assertProductionConfig } = require("./config/production");

// 3. Load the engine
const engine = require("@core/core/engine");
const server = require("@core/server");
const logger = require("@utils/logger");
const dbMigrator = require("./db/migrate");
const db = require("@core/services/postgres");
const configService = require("@core/services/configService");
const integrationRuntime = require("@core/services/integrationRuntime");
const dataCuller = require("@core/services/dataCuller");
const jobWorkerSupervisor = require("@core/services/jobWorkerSupervisor");
const jobQueue = require("@core/services/jobQueue");
const socketXExecutionService = require("@core/services/socketXExecutionService");
const ExecutionAuthority = require("@core/core/execution/ExecutionAuthority");
const RuntimeRegistry = require("@core/core/runtime/RuntimeRegistry");
const { TradingAccountRepository } = require("./packages/corex-gateway/src/account/TradingAccountRepository");
const strategyRuntime = require("@core/modules/strategyRuntime");
const readline = require("readline");

let controlsBound = false;
let restartInFlight = false;
let _shuttingDown = false;

function listRegisteredRoutes() {
    const app = server?.app;
    const stack = app?._router?.stack || app?.router?.stack || [];
    const routes = [];

    const walk = (layers, prefix = "") => {
        for (const layer of layers || []) {
            if (layer.route?.path && layer.route.methods) {
                const path = `${prefix}${layer.route.path}`;
                const methods = Object.keys(layer.route.methods)
                    .filter((m) => layer.route.methods[m])
                    .map((m) => m.toUpperCase())
                    .join(",");
                routes.push(`${methods} ${path}`);
                continue;
            }
            if (!layer.name || !layer.handle?.stack) continue;
            const mount = layer.regexp?.source
                ?.replace("^\\", "")
                ?.replace("\\/?(?=\\/|$)", "")
                ?.replace(/\\\//g, "/")
                ?.replace(/[$]/g, "") || "";
            walk(layer.handle.stack, `${prefix}${mount}`);
        }
    };

    walk(stack);
    return routes.sort((a, b) => a.localeCompare(b));
}

function bindTerminalControls() {
    if (controlsBound || !process.stdin.isTTY) return;
    controlsBound = true;
    readline.emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true);
    process.stdin.resume();

    process.stdin.on("keypress", async (str, key = {}) => {
        if (key.ctrl && key.name === "c") {
            await handleExit("SIGINT");
            return;
        }

        if (key.ctrl && key.name === "d") {
            await handleExit("Ctrl+D");
            return;
        }

        if (key.ctrl && key.name === "r") {
            if (restartInFlight) return;
            restartInFlight = true;
            logger.info("Ctrl+R detected: restarting engine...");
            try {
                await engine.restart();
                logger.info("Engine restart completed.");
            } catch (err) {
                logger.error(`Engine restart failed: ${err.message}`);
            } finally {
                restartInFlight = false;
            }
            return;
        }

        if (key.ctrl && key.name === "l") {
            console.clear();
            logger.info("Console cleared.");
            return;
        }

        if (key.ctrl && key.name === "p") {
            const routes = listRegisteredRoutes();
            logger.info(`Registered routes (${routes.length}):`);
            routes.forEach((r) => logger.info(`  ${r}`));
            return;
        }

        if (str === "?" || (key.ctrl && key.name === "h")) {
            logger.info("Terminal controls: Ctrl+R restart engine | Ctrl+P list routes | Ctrl+L clear console | Ctrl+D stop engine | Ctrl+C exit");
        }
    });

    logger.info("Terminal controls enabled: Ctrl+R restart | Ctrl+P routes | Ctrl+L clear | Ctrl+D stop | ? help");
}

async function bootstrap() {
    try {
        assertProductionConfig();
        await dbMigrator.run();
        configService.init();
        await configService.load();
        const persistedEngine = configService.getSync("engine", null);
        if (persistedEngine && typeof persistedEngine === "object") {
            engine.updateSettings(persistedEngine);
            logger.info("Applied persisted engine settings from DB config.");
        }
        integrationRuntime.init();
        await integrationRuntime.refresh();
        await engine.start();

        // Build the one Socket_X command path before the HTTP server starts
        // accepting /socketx upgrades and before the worker can claim a command
        // job. The worker's IPC execution request has no handler without this
        // registration, so it must happen first.
        const socketXReady = db.hasDbConfig();
        if (socketXReady) {
            socketXExecutionService.start({
                jobWorkerSupervisor,
                jobQueue,
                executionAuthority: ExecutionAuthority.instance,
                runtimeRegistry: RuntimeRegistry,
                accountRepository: new TradingAccountRepository({ pool: db.getPool() }),
            });
        }

        await server.start();
        dataCuller.start();
        if (socketXReady) {
            jobWorkerSupervisor.start();
        }
        bindTerminalControls();
        logger.info("CoreX Ready to use...");
    } catch (err) {
        console.error("Bootstrap Failed:", err);
        process.exit(1);
    }
}

async function handleExit(signal) {
    if (_shuttingDown) {
        logger.info(`Already shutting down (signal=${signal}), ignoring duplicate request.`);
        return;
    }
    _shuttingDown = true;
    logger.info(`Received ${signal}. Shutting down gracefully...`);
    if (process.stdin.isTTY && process.stdin.isRaw) {
        try { process.stdin.setRawMode(false); } catch (e) { /* ignore */ }
    }

    let exitCode = 0;
    // Ensure we always exit even if some shutdown steps hang or reject
    const forcedExitTimer = setTimeout(() => {
        logger.warn("Graceful shutdown timed out, forcing exit.");
        process.exit(1);
    }, Number(process.env.COREX_SHUTDOWN_FORCE_MS || 5000));

    try {
        try { await engine.stop(); } catch (e) { logger.warn(`engine.stop() failed: ${e?.message || e}`); exitCode = 1; }
        try { await server.stop(); } catch (e) { logger.warn(`server.stop() failed: ${e?.message || e}`); exitCode = 1; }
        try { await strategyRuntime.stop(); } catch (e) { logger.warn(`strategyRuntime.stop() failed: ${e?.message || e}`); exitCode = 1; }
        try { dataCuller.stop(); } catch (e) { logger.warn(`dataCuller.stop() failed: ${e?.message || e}`); exitCode = 1; }
        try { socketXExecutionService.stop(); } catch (e) { logger.warn(`socketXExecutionService.stop() failed: ${e?.message || e}`); exitCode = 1; }
        try { await jobWorkerSupervisor.stop(); } catch (e) { logger.warn(`jobWorkerSupervisor.stop() failed: ${e?.message || e}`); exitCode = 1; }
        try { await db.close(); } catch (e) { logger.warn(`db.close() failed: ${e?.message || e}`); exitCode = 1; }
    } catch (err) {
        logger.error(`Unexpected error during shutdown: ${err?.message || err}`);
        exitCode = 1;
    } finally {
        clearTimeout(forcedExitTimer);
        // give logger a brief moment to flush
        setTimeout(() => process.exit(exitCode), 50);
    }
}

bootstrap();

process.on("SIGINT", () => {
    handleExit("SIGINT").catch((err) => {
        logger.error(`Error while handling SIGINT: ${err?.message || err}`);
        process.exit(1);
    });
});
process.on("SIGTERM", () => {
    handleExit("SIGTERM").catch((err) => {
        logger.error(`Error while handling SIGTERM: ${err?.message || err}`);
        process.exit(1);
    });
});

process.on("unhandledRejection", (reason, promise) => {
    logger.error("Unhandled Rejection at:", promise, "reason:", reason);
    // Triggering graceful shutdown on unhandled rejections prevents stale DB locks
    handleExit("unhandledRejection");
});

process.on("uncaughtException", (err, origin) => {
    logger.error(`Caught exception: ${err}\n` + `Exception origin: ${origin}`);
    // It's not safe to continue after an uncaught exception
    handleExit("uncaughtException");
});
