"use strict";
/**
 * Global symbol registry (base/quote model). Bases and quotes are stored
 * separately; canonical symbols are composed lazily and cached on first use.
 */
const { resolveInstrument } = require("corex-broker-contract");

const S = s => new Set(s.split(" "));
const FIAT = S("USD EUR GBP JPY CHF CAD AUD NZD SEK NOK DKK PLN CZK HUF TRY ZAR MXN SGD HKD CNH CNY INR BRL RUB ILS THB KRW");
const CRYPTO = S("BTC ETH XRP LTC BCH ADA SOL DOGE DOT LINK AVAX MATIC XLM TRX ATOM ETC FIL NEAR APT ARB OP SHIB BNB USDC");
const METALS = S("XAU XAG XPT XPD");
const INDICES = S("SPX NAS DJI UKX DEU FRA JPN AUS HKG");
const COMMODITIES = S("WTI BRT NG XCU ZW ZC ZS");
const QUOTES = S("USD EUR GBP JPY CHF CAD AUD NZD USDT");

const _registry = new Map(); // canonical -> {canonical, base, quote, assetClass, pipScale}
const _bases = new Set([...FIAT, ...CRYPTO, ...METALS, ...INDICES, ...COMMODITIES]);
const _quotes = new Set(QUOTES);

const up = s => String(s).toUpperCase();
const inst = c => resolveInstrument(c) || {};
const pipScaleFor = c => (c.endsWith("JPY") ? 2 : 4);
const classify = (b, q) =>
    FIAT.has(b) && FIAT.has(q) ? "fx"
    : CRYPTO.has(b) && (q === "USD" || q === "USDT") ? "crypto"
    : METALS.has(b) ? "metal"
    : INDICES.has(b) ? "index"
    : COMMODITIES.has(b) ? "commodity"
    : "other";

/** Build and cache an entry; `o` holds optional explicit overrides. */
function _store(c, b, q, i, o = {}) {
    const entry = {
        canonical: c, base: b, quote: q,
        assetClass: o.assetClass || i.assetClass || classify(b, q),
        pipScale: o.pipScale !== undefined ? Number(o.pipScale) : i.pipScale || pipScaleFor(c)
    };
    _registry.set(c, entry);
    return entry;
}

/** Register base symbols available for dynamic generation. */
const registerBases = bases => { for (const b of bases) if (b) _bases.add(up(b)); };
/** Register quote symbols available for dynamic generation. */
const registerQuotes = quotes => { for (const q of quotes) if (q) _quotes.add(up(q)); };

/** Eagerly register { base, quote, assetClass?, pipScale? } entries (one or many). */
function register(symbols) {
    for (const e of [].concat(symbols)) {
        if (!e?.base || !e.quote) continue;
        const b = up(e.base), q = up(e.quote), c = b + q;
        _bases.add(b);
        _quotes.add(q);
        _store(c, b, q, inst(c), e);
    }
}

/** Resolve by base/quote; composes and caches the symbol if both parts are known. */
function resolveByBaseQuote(base, quote) {
    if (!base || !quote) return null;
    const b = up(base), q = up(quote), c = b + q;
    return _registry.get(c) || (_bases.has(b) && _quotes.has(q) ? _store(c, b, q, inst(c)) : null);
}

/**
 * Resolve any symbol-like value: registry -> broker contract -> decomposition
 * into known base x known quote (longest base first).
 */
function resolve(symbolLike) {
    if (!symbolLike) return null;
    const c = up(symbolLike).replace(/[/_.-]/g, "");
    if (_registry.has(c)) return _registry.get(c);

    const i = inst(c);
    if (i.canonical) {
        const entry = {
            canonical: i.canonical, base: i.base || null, quote: i.quote || null,
            assetClass: i.assetClass || "other", pipScale: i.pipScale || pipScaleFor(c)
        };
        _registry.set(c, entry);
        return entry;
    }

    for (let n = c.length - 1; n > 0; n--) {
        const b = c.slice(0, n), q = c.slice(n);
        if (_bases.has(b) && _quotes.has(q)) return resolveByBaseQuote(b, q);
    }
    return null;
}

module.exports = {
    register, registerBases, registerQuotes, resolveByBaseQuote, resolve,
    list: () => [..._registry.keys()],
    listBases: () => [..._bases].sort(),
    listQuotes: () => [..._quotes].sort(),
    clear: () => { _registry.clear(); _bases.clear(); _quotes.clear(); }
};
