"use strict";

require("dotenv").config({ quiet: true }); // Ensure env vars are loaded first
const express = require("express");
const http = require("http");
const cors = require("cors");
const logger = require("@utils/logger");
const configService = require("@core/services/configService");
const pgStore = require("@core/services/pgStore");
const wsTicketService = require("@core/services/wsTicketService");
const { createWsUpgradeAuthenticator } = require("@core/services/wsUpgradeAuthenticator");

// 1. Core Domain Routes
const strategyRoutes = require("@core/routes/strategyController");
const executionRoutes = require("@core/routes/executionController");
const backtestRoutes = require("@core/routes/backtestController");
const systemRoutes = require("@core/routes/systemController");
const authRoutes = require("@core/routes/authController");
const authGuard = require("@core/middleware/authGuard");
const rateLimit = require("@core/middleware/rateLimit");
const settingsRoutes = require("@core/routes/settingsController");
const { accountConnectorRouter, accountRepository } = require("@core/routes/settingsController");
const pluginInstallationRepository = require("@core/services/pluginInstallationService");
const dataRoutes     = require("@core/routes/dataController");

// 2. Services
const broadcaster = require("@core/services/broadcaster");
const accountingExecutionService = require("@core/services/accountingExecutionService");
const socketXExecutionService = require("@core/services/socketXExecutionService");
const socketXTransport = require("@core/services/socketXTransport");
const { RuntimeBrokerFactory } = require("corex-broker-contract");
const {
    PluginManager,
    CapabilityRegistry,
    createIntegrationRouter,
    createCapabilityRouter,
    createPluginRouter,
    createConnectionRouter,
    createOperationRouter,
    SocketXInbox,
} = require("../packages/corex-gateway/index.js");
const { providerPluginRegistry, ProviderManifest } = require("@data");
const { connectionsService, listConnectorSchemas } = require("corex-accounts");
const jobQueue = require("@core/services/jobQueue");

function createProviderCatalogue() {
    const executionConnectorIds = new Set(listConnectorSchemas()
        .filter((item) => item.axis === "execution" && item.connectorType !== "paper")
        .map((item) => item.connectorType));
    const executionDescriptors = ProviderManifest.listManifestsByAxis("execution")
        .filter((manifest) => executionConnectorIds.has(manifest.id))
        .map((manifest) => ({
            id: manifest.id,
            name: manifest.id,
            axis: "execution",
            version: manifest.version,
            capabilities: {},
            credentialKeys: manifest.credentialKeys || [],
            verified: manifest.verified === true
        }));
    const descriptors = new Map([
        ...providerPluginRegistry.list().map((descriptor) => [descriptor.id, descriptor]),
        ...executionDescriptors.map((descriptor) => [descriptor.id, descriptor])
    ]);
    return {
        list: () => Array.from(descriptors.values()),
        getDescriptor: (id) => descriptors.get(String(id || "")) || null
    };
}

const integrationPluginManager = new PluginManager({ providerRegistry: createProviderCatalogue(), defaultAxis: "data" });
const capabilityRegistry = new CapabilityRegistry({ pluginManager: integrationPluginManager });
const socketXInbox = new SocketXInbox({ jobQueue });

let upgradeHandler = null;

const app = express();
const server = http.createServer(app);

let runtimeConfigured = false;
let routesConfigured = false;

function applyRuntimeConfig() {
    if (runtimeConfigured) return;
    const get = typeof configService.getSync === "function" ? configService.getSync : () => undefined;
    const corsOriginConfig = get("server.corsOrigin", process.env.CORS_ORIGIN || "http://localhost:5173")
        || process.env.CORS_ORIGIN
        || "http://localhost:5173";
    // Accept an explicit comma-separated allowlist for deployed frontends while
    // keeping each allowed origin exact. Never replace this with a wildcard for
    // authenticated account and trading APIs.
    const corsOrigins = (Array.isArray(corsOriginConfig)
        ? corsOriginConfig
        : String(corsOriginConfig).split(","))
        .map((origin) => String(origin).trim())
        .filter(Boolean);
    app.use(cors({
        origin: corsOrigins.length > 1 ? corsOrigins : (corsOrigins[0] || "http://localhost:5173"),
        methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
        allowedHeaders: ["Content-Type", "x-admin-key", "Authorization"]
    }));

    const JSON_LIMIT = get("server.jsonLimit", process.env.JSON_LIMIT || "1mb") || "1mb";
    app.use(express.json({ limit: JSON_LIMIT }));

    runtimeConfigured = true;
}

function registerRoutes() {
    if (routesConfigured) return;
    app.use("/api/auth", rateLimit({
        keyFn: (req) => String(req.ip || "anon"),
        max: Math.max(10, Number(process.env.COREX_AUTH_RATE_LIMIT_MAX || 120))
    }), authRoutes);

    // Domain Routing
    const userLimiter = rateLimit({
        keyFn: (req) => String(req.user?.sub || req.ip || "anon"),
        max: Math.max(50, Number(process.env.COREX_API_RATE_LIMIT_MAX || 600))
    });

    app.use("/api/integrations", authGuard, userLimiter,
        createIntegrationRouter({
            pluginManager: integrationPluginManager,
            capabilityRegistry,
            installationRepository: pluginInstallationRepository
        }));
    app.use("/api/capabilities", authGuard, userLimiter,
        createCapabilityRouter({ capabilityRegistry, installationRepository: pluginInstallationRepository }));

    app.use("/api/strategies", authGuard, userLimiter, strategyRoutes);
    app.use("/api/run", authGuard, userLimiter, executionRoutes);
    app.use("/api/backtest", authGuard, userLimiter, backtestRoutes);
    app.use("/api/system", authGuard, userLimiter, systemRoutes);
    app.use("/api/settings", authGuard, userLimiter, settingsRoutes);
    app.use("/api/accounts", authGuard, userLimiter, accountConnectorRouter);
    app.use("/api/data",     authGuard, userLimiter, dataRoutes);

    app.use("/api/plugins", authGuard, userLimiter,
        createPluginRouter({
            pluginManager: integrationPluginManager,
            capabilityRegistry,
            installationRepository: pluginInstallationRepository
        }));
    app.use("/api/connections", authGuard, userLimiter,
        createConnectionRouter({
            connectionsService,
            pluginManager: integrationPluginManager,
            accountRepository,
            installationRepository: pluginInstallationRepository,
        }));
    app.use("/api/operations", authGuard, userLimiter,
        createOperationRouter({ inbox: socketXInbox }));

    // Lightweight public liveness endpoints for process supervisors.
    app.get("/ping", (req, res) => res.send("PONG"));
    app.get("/healthz", (req, res) => {
        res.status(200).json({
            success: true,
            payload: {
                status: "ok",
                uptimeSeconds: Math.floor(process.uptime()),
                timestamp: new Date().toISOString()
            }
        });
    });
    routesConfigured = true;
}

const getPort = () => {
    const get = typeof configService.getSync === "function" ? configService.getSync : () => undefined;
    const raw = get("server.port", process.env.PORT || 3000);
    const num = Number(raw);
    return Number.isFinite(num) ? num : 3000;
};

function start() {
    return new Promise((resolve, reject) => {
        if (server.listening) return resolve(server);
        applyRuntimeConfig();
        registerRoutes();
        RuntimeBrokerFactory.setExecutionFillHandler(accountingExecutionService.handleFill);
        RuntimeBrokerFactory.setAccountingStateProvider(accountingExecutionService);
        accountingExecutionService.start();
        const authenticateUpgrade = createWsUpgradeAuthenticator({
            ticketService: wsTicketService,
            validateToken: (token) => authGuard.validateTokenForWs(token),
        });

        // Mount the Socket_X transport at /socketx. Authentication and identity
        // are enforced by the protocol handshake (HELLO + SocketXIdentityResolver);
        // LIVE orders are denied by ExecutionAuthority, not by the transport.
        socketXTransport.initServer({
            getServer: () => socketXExecutionService.getServer(),
        });

        // Traffic controller for WebSocket upgrades
        upgradeHandler = async (request, socket, head) => {
            try {
                const { pathname } = new URL(request.url, `http://${request.headers.host}`);
                if (pathname === "/ws") {
                    const user = await authenticateUpgrade(request);
                    if (!user) return socket.destroy();
                    request.user = user;
                    if (!broadcaster.wss) return socket.destroy();
                    broadcaster.wss.handleUpgrade(request, socket, head, (ws) => {
                        broadcaster.wss.emit("connection", ws, request);
                    });
                    return;
                }
                if (pathname === "/socketx") {
                    if (socketXTransport.handleUpgrade(request, socket, head)) return;
                    return socket.destroy();
                }
                socket.destroy();
            } catch {
                socket.destroy();
            }
        };
        server.on("upgrade", upgradeHandler);
        const onStartupError = (error) => reject(error);
        server.once("error", onStartupError);
        const port = getPort();

        broadcaster.initServer(server);

        server.listen(port, () => {
            server.removeListener("error", onStartupError);
            logger.info(`CoreX Hub READY on port ${port}`);
            logger.info("System Bootstrapped Successfully.");
            resolve(server);
        });
    });
}

async function stop() {
    if (upgradeHandler) {
        server.removeListener("upgrade", upgradeHandler);
        upgradeHandler = null;
    }
    socketXTransport.close();
    await accountingExecutionService.stop();
    RuntimeBrokerFactory.setExecutionFillHandler(null);
    RuntimeBrokerFactory.setAccountingStateProvider(null);
    if (!server.listening) return;
    broadcaster.stop();
    await new Promise((resolve) => server.close(() => resolve()));
}

module.exports = {
    app,
    server,
    start,
    stop,
    registerRoutes
};