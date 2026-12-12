"use strict";

/**
 * Normalize a strategy signal into the execution intent contract.
 *
 * CoreX strategies return legacy action objects (`entryLong`, `exitAll`,
 * `flipToShort`, ...). The package simulation loop consumes one normalized
 * intent shape. This is the single translation used on the production path.
 */
function normalizeSignal(signal) {
    if (!signal || typeof signal !== "object") return null;

    const intentRaw = signal.intent || signal.action || signal.type;
    const sideRaw = signal.side || signal.direction || signal.orderSide;
    const intent = String(intentRaw || "").toUpperCase();
    let side = String(sideRaw || "").toLowerCase();

    if (!side && (intent === "BUY" || intent === "LONG")) side = "long";
    if (!side && (intent === "SELL" || intent === "SHORT")) side = "short";
    if (side === "buy") side = "long";
    if (side === "sell") side = "short";

    return {
        intent,
        side,
        price: Number(signal.price),
        symbol: signal.symbol,
        quantity: Number(signal.quantity),
        sl: Number.isFinite(Number(signal.sl)) ? Number(signal.sl) : undefined,
        tp: Number.isFinite(Number(signal.tp)) ? Number(signal.tp) : undefined,
        trailPct: Number(signal.trailPct ?? 0) || 0,
        raw: signal
    };
}

module.exports = { normalizeSignal };