"use strict";

const logger = require("@utils/logger");
const { bus, EVENTS } = require("@events/bus");

const log = logger.createModuleLogger("INTEGRATIONS", { category: "system" });

let initialized = false;

async function refresh() {
    // Provider credentials and connection settings are resolved per account
    // by ConnectionRuntimeResolver. This module intentionally does not mirror
    // user-owned settings into process.env or a process-wide provider.
    log.info("Account-scoped integrations are resolved when a runtime starts.");
}

function init() {
    if (initialized) return;
    initialized = true;

    bus.on(EVENTS.SYSTEM.CONFIG_REFRESH, refresh);
}

module.exports = {
    init,
    refresh
};

