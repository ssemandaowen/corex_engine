"use strict";

/**
 * Explicitly unavailable until a verified MetaApi transport is configured.
 * This adapter must never manufacture broker acknowledgements or snapshots.
 */
class MetaApiConnector {
    constructor(config = {}) {
        this.config = config;
        this.type = "METAAPI";
        this.userId = config.userId || null;
        this.mode = config.mode || null;
    }

    async executeOrder() {
        return this._notImplemented("Broker order execution");
    }

    async liquidatePosition() {
        return this._notImplemented("Broker position liquidation");
    }

    async getPositionSnapshot() {
        throw this._unavailableError("Broker position snapshot");
    }

    async getEquity() {
        throw this._unavailableError("Broker equity snapshot");
    }

    _unavailableError(operation) {
        const error = new Error(`${operation} requires a verified MetaApi transport.`);
        error.code = "LIVE_CONNECTOR_NOT_IMPLEMENTED";
        return error;
    }

    _notImplemented(operation) {
        return {
            success: false,
            code: "LIVE_CONNECTOR_NOT_IMPLEMENTED",
            message: `${operation} requires a verified MetaApi transport and broker acknowledgement.`,
        };
    }
}

module.exports = MetaApiConnector;
