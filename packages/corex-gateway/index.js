"use strict";

/**
 * corex-gateway — Index
 *
 * Gateway/transport layer for CoreX. Owns Socket_X protocol, account model,
 * connection lifecycle, and the auth/risk injection points.
 *
 * Public API: re-exports all Socket_X, account, and HTTP symbols.
 */

const { MessageEnvelope, REASON_CODES } = require("./src/socketx/MessageEnvelope");
const { SocketXConnection } = require("./src/socketx/SocketXConnection");
const { SocketXServer } = require("./src/socketx/SocketXServer");
const { RiskGateway } = require("./src/socketx/RiskGateway");
const { Account } = require("./src/account/Account");
const { TradingAccountRepository } = require("./src/account/TradingAccountRepository");
const { InMemoryAccountRepository } = require("./src/account/InMemoryAccountRepository");
const { generateAccountId, generateUlid, parseAccountId } = require("./src/account/AccountId");
const { createAccountRouter } = require("./src/http/accountRoutes");
const { createIntegrationRouter } = require("./src/http/integrationRoutes");
const { createCapabilityRouter } = require("./src/http/capabilityRoutes");
const { createPluginRouter } = require("./src/http/pluginRoutes");
const { createConnectionRouter } = require("./src/http/connectionRoutes");
const { createOperationRouter } = require("./src/http/operationRoutes");
const { SocketXInbox, COMMAND_JOB_TYPE, buildIdempotencyKey } = require("./src/socketx/SocketXInbox");
const { PluginManager } = require("./src/plugin/PluginManager");
const { ConnectionManager } = require("./src/plugin/ConnectionManager");
const { CapabilityRegistry } = require("./src/plugin/CapabilityRegistry");
const { PluginInstallationRepository } = require("./src/plugin/PluginInstallationRepository");

module.exports = {
    MessageEnvelope,
    REASON_CODES,
    SocketXConnection,
    SocketXServer,
    RiskGateway,
    Account,
    TradingAccountRepository,
    InMemoryAccountRepository,
    generateAccountId,
    generateUlid,
    parseAccountId,
    createAccountRouter,
    createIntegrationRouter,
    createCapabilityRouter,
    createPluginRouter,
    createConnectionRouter,
    createOperationRouter,
    PluginManager,
    ConnectionManager,
    CapabilityRegistry,
    PluginInstallationRepository,
    SocketXInbox,
    COMMAND_JOB_TYPE,
    buildIdempotencyKey,
};
