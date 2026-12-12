"use strict";

/**
 * TwelveDataProvider.js
 *
 * Account-scoped Twelve Data adapter. Owns a dedicated transport instance
 * for REST history and WebSocket streaming; no process-wide broker transport instance.
 *
 * DESIGN NOTES
 * ────────────
 * - Provider adapter owns an isolated transport instance. The transport owns
 *   HTTP/WebSocket resources, subscription state and reconnection.
 * - Canonical symbols stay internal; the adapter formats them for Twelve Data
 *   (EURUSD → EUR/USD) on every outbound path (REST history, WS subscribe,
 *   WS unsubscribe, REST price polling). Inbound ticks and returned bars are
 *   normalized back to the canonical identity.
 * - Provider output uses canonical CoreX symbols; Twelve Data wire formatting
 *   remains contained at this provider boundary.
 */

const { TwelveDataTransport } = require("./twelvedata/TwelveDataTransport");
const { SymbolNormalizer } = require("corex-broker-contract");
const {
    DataProviderContract,
    validateProviderImplementation,
    DataProviderError
} = require("../DataProviderContract");
const { toProviderSymbol: formatTwelveDataSymbol } = require("./twelvedata/symbolFormat");

const SUPPORTED_INTERVALS = ["1m", "5m", "15m", "1h", "4h", "1d"];
const MAX_BARS = 5000;

class TwelveDataProvider extends DataProviderContract {
    /**
     * @param {Object} [opts]
     * @param {string} [opts.apiKey] — injected account-owned API key
     * @param {Object} [opts.transport] — injected provider transport (tests)
     */
    constructor(opts = {}) {
        super();
        this._transport = opts.transport || new TwelveDataTransport({ apiKey: opts.apiKey });
        this._apiKey = opts.apiKey || null;
        this._sourceId = opts.sourceId || null;
        // Credentials are injected from the account-owned connection snapshot.
        // Provider adapters must never read user credentials from process.env.
        this._lastHeartbeat = null;

        this._wrapTickNormalization();

        validateProviderImplementation(this);
    }

    /**
     * Wrap the transport instance's _normalize and fetchLatestPrice so that every
     * tick emitted on the bus carries a canonical symbol.
     * Each provider owns its transport; the marker prevents accidental double wrapping.
     */
    _wrapTickNormalization() {
        if (!this._transport || this._transport.__symbolNormalized) return;

        if (typeof this._transport._normalize === "function") {
            const originalNormalize = this._transport._normalize.bind(this._transport);
            this._transport._normalize = (data, symbolOverride = null) => {
                const tick = originalNormalize(data, symbolOverride);
                if (tick && tick.symbol) {
                    const { symbol } = SymbolNormalizer.normalize(tick.symbol);
                    tick.symbol = symbol;
                    if (this._sourceId) tick.providerSourceId = this._sourceId;
                }
                return tick;
            };
        }

        if (typeof this._transport.fetchLatestPrice === "function") {
            const originalFetchLatest = this._transport.fetchLatestPrice.bind(this._transport);
            this._transport.fetchLatestPrice = async (symbol) => {
                const canonical = SymbolNormalizer.normalize(symbol).symbol;
                const tick = await originalFetchLatest(this.toProviderSymbol(canonical));
                if (tick) tick.symbol = canonical || SymbolNormalizer.normalize(tick.symbol).symbol;
                return tick;
            };
        }

        this._transport.__symbolNormalized = true;
    }

    /**
     * connect()
     * Delegates to the transport instance's connect(). If a runtime API key was
     * supplied via constructor opts, it is applied first via
     * applyRuntimeConfig().
     */
    async connect() {
        if (this._apiKey) {
            this._transport.applyRuntimeConfig({ apiKey: this._apiKey });
        }
        const status = this._transport.getStatus?.() || {};
        if (!Array.isArray(status.symbols) || status.symbols.length === 0) {
            return { connected: false, deferred: true, reason: "SYMBOLS_NOT_REGISTERED" };
        }
        return this._transport.connect();
    }

    /**
     * toProviderSymbol(symbol, opts)
     *
     * Canonical CoreX symbol → Twelve Data wire symbol (EURUSD → EUR/USD).
     * See providers/twelvedata/symbolFormat.js.
     */
    toProviderSymbol(symbol, opts = {}) {
        const { symbol: canonical } = SymbolNormalizer.normalize(symbol);
        if (!canonical && symbol == null) return "";
        return formatTwelveDataSymbol(canonical || symbol, opts);
    }

    /**
     * subscribe(symbols)
     *
     * Canonicalizes caller symbols, formats them for Twelve Data and updates
     * this provider instance's authoritative subscription set.
     */
    async subscribe(symbols) {
        const arr = Array.isArray(symbols) ? symbols : [];
        const providerSymbols = arr
            .map((s) => this.toProviderSymbol(s))
            .filter(Boolean);
        if (providerSymbols.length === 0) return;

        const current = this._transport.getStatus().symbols || [];
        const next = Array.from(new Set([...current, ...providerSymbols]));
        await this._transport.updateSymbols(next);

        // Provider selection happens during engine boot, before any strategy
        // runtime exists. In that case connect() correctly declines because
        // the symbol registry is empty. A later runtime subscription must
        // therefore start the transport after registering its first symbols.
        // Do not open a second socket while the provider transport is already
        // connecting, open, or closing; its open/close handlers own that race.
        const status = typeof this._transport.getStatus === "function"
            ? this._transport.getStatus()
            : {};
        const socketState = this._transport.stream?.readyState;
        const socketBusy = socketState === 0 || socketState === 1 || socketState === 2;
        if (!status.connected && !socketBusy && typeof this._transport.connect === "function") {
            await this.connect();
        }
    }

    /**
     * unsubscribe(symbols)
     *
     * The provider transport exposes updateSymbols() as an authoritative set
     * replacement. Remove symbols by set-difference in canonical symbol space.
     */
    async unsubscribe(symbols) {
        const toRemove = new Set(
            (Array.isArray(symbols) ? symbols : []).map((s) => SymbolNormalizer.normalize(s).symbol).filter(Boolean)
        );
        if (toRemove.size === 0) return;

        const current = this._transport.getStatus().symbols || [];
        const remaining = current.filter((s) => !toRemove.has(SymbolNormalizer.normalize(s).symbol));
        this._transport.updateSymbols(remaining);
    }

    /**
     * fetchHistory({ symbol, interval, outputsize })
     * Formats the symbol for Twelve Data, fetches, then re-tags returned bars
     * with the canonical symbol so the rest of CoreX never sees provider form.
     */
    async fetchHistory({ symbol, interval, outputsize, signal }) {
        const { symbol: canonical } = SymbolNormalizer.normalize(symbol);
        if (!canonical) {
            throw new DataProviderError("SYMBOL_NOT_FOUND", {
                provider: "twelvedata",
                symbol: symbol == null ? null : String(symbol),
                message: "A non-empty symbol is required for a historical fetch."
            });
        }

        try {
            const bars = await this._transport.fetchHistory({
                symbol: this.toProviderSymbol(canonical),
                interval,
                outputsize,
                signal
            });
            if (!Array.isArray(bars)) return bars;
            return bars.map((bar) => (bar && typeof bar === "object" ? { ...bar, symbol: canonical } : bar));
        } catch (err) {
            if (signal?.aborted || err?.name === "AbortError" || err?.code === "ERR_CANCELED") {
                throw err;
            }
            throw this._mapTransportError(err, canonical);
        }
    }

    /**
     * Map transport failures onto the typed provider error set.
     * DataProviderError instances are passed through untouched.
     */
    _mapTransportError(err, symbol) {
        if (err instanceof DataProviderError) return err;

        const message = String(err?.message || err || "");
        const status = err?.response?.status;

        if (err?.code === "PROVIDER_KEY_MISSING" || message.startsWith("PROVIDER_KEY_MISSING")) {
            return new DataProviderError("PROVIDER_KEY_MISSING", {
                provider: "twelvedata",
                symbol,
                message,
                cause: err
            });
        }

        if (message.startsWith("DATA_UNAVAILABLE") || status === 404) {
            return new DataProviderError("SYMBOL_NOT_FOUND", {
                provider: "twelvedata",
                symbol,
                message: message || `Symbol '${symbol}' not found.`,
                cause: err
            });
        }

        if (status === 401 || status === 403) {
            return new DataProviderError("AUTH_FAILED", {
                provider: "twelvedata",
                symbol,
                message: message || "Twelve Data rejected the credentials.",
                cause: err
            });
        }

        return new DataProviderError("PROVIDER_UNAVAILABLE", {
            provider: "twelvedata",
            symbol,
            message: message || "Twelve Data request failed.",
            cause: err
        });
    }

    /**
     * getCapabilities()
     *
     * @returns {{ maxBars: number, supportedIntervals: string[], streaming: boolean }}
     */
    getCapabilities() {
        return {
            maxBars: MAX_BARS,
            supportedIntervals: [...SUPPORTED_INTERVALS],
            streaming: true
        };
    }

    /**
     * getStatus()
     * Delegates to the transport instance's getStatus() and augments with the
     * contract-required `authorized` and `lastHeartbeat` fields.
     */
    getStatus() {
        const base = typeof this._transport.getStatus === "function"
            ? this._transport.getStatus()
            : {};
        const apiKey = this._apiKey || this._transport?.config?.apiKey;
        return {
            connected: !!base.connected,
            authorized: !!apiKey,
            lastHeartbeat: this._lastHeartbeat,
            ...base
        };
    }

    /**
     * cleanup()
     * Delegates to the transport instance's cleanup().
     */
    async cleanup() {
        return this._transport.cleanup();
    }
}

function create(opts = {}) {
    return new TwelveDataProvider(opts);
}

module.exports = {
    TwelveDataProvider,
    create,
    MAX_BARS,
    SUPPORTED_INTERVALS,
    CODES: DataProviderError.CODES
};
