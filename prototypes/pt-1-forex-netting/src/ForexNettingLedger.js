"use strict";

const QUANTITY_EPSILON = 1e-12;

function normalizeSymbol(value) {
    const symbol = String(value || "").toUpperCase().replaceAll("/", "").replaceAll("_", "").replaceAll("-", "").replaceAll(".", "");
    if (!/^[A-Z]{6}$/.test(symbol)) {
        throw new TypeError("PT-1 supports one six-letter forex currency pair per ledger.");
    }
    return symbol;
}

function normalizeCurrency(value, fallback) {
    const currency = String(value || fallback).toUpperCase();
    if (!/^[A-Z]{3}$/.test(currency)) {
        throw new TypeError("Account currency must be a three-letter currency code.");
    }
    return currency;
}

function requirePositiveFinite(value, name) {
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) {
        throw new RangeError(`${name} must be a finite number greater than zero.`);
    }
    return number;
}

function requireNonNegativeFinite(value, name) {
    const number = Number(value);
    if (!Number.isFinite(number) || number < 0) {
        throw new RangeError(`${name} must be a finite number greater than or equal to zero.`);
    }
    return number;
}

class ForexNettingLedger {
    constructor({ symbol, initialBalance, accountCurrency } = {}) {
        this.symbol = normalizeSymbol(symbol);
        this.quoteCurrency = this.symbol.slice(3);
        this.accountCurrency = normalizeCurrency(accountCurrency, this.quoteCurrency);

        if (this.accountCurrency !== this.quoteCurrency) {
            throw new RangeError(
                "PT-1 requires the account currency to match the forex pair quote currency; FX conversion is out of scope."
            );
        }

        this.initialBalance = requireNonNegativeFinite(initialBalance, "initialBalance");
        this.balance = this.initialBalance;
        this.realizedPnl = 0;
        this.lastPrice = null;
        this.position = {
            signedQuantity: 0,
            averageEntryPrice: 0
        };
    }

    execute({ side, quantity, price } = {}) {
        const normalizedSide = String(side || "").toUpperCase();
        const orderSign = normalizedSide === "BUY" || normalizedSide === "LONG"
            ? 1
            : normalizedSide === "SELL" || normalizedSide === "SHORT"
                ? -1
                : 0;

        if (orderSign === 0) {
            throw new TypeError("side must be BUY/LONG or SELL/SHORT.");
        }

        const orderQuantity = requirePositiveFinite(quantity, "quantity");
        const executionPrice = requirePositiveFinite(price, "price");
        const currentSignedQuantity = this.position.signedQuantity;
        const currentAverage = this.position.averageEntryPrice;

        let closedQuantity = 0;
        let openedQuantity = 0;
        let realizedPnl = 0;

        if (
            Math.abs(currentSignedQuantity) <= QUANTITY_EPSILON ||
            Math.sign(currentSignedQuantity) === orderSign
        ) {
            const currentQuantity = Math.abs(currentSignedQuantity);
            const nextQuantity = currentQuantity + orderQuantity;
            const weightedEntry = (
                currentQuantity * currentAverage +
                orderQuantity * executionPrice
            ) / nextQuantity;

            this.position = {
                signedQuantity: orderSign * nextQuantity,
                averageEntryPrice: weightedEntry
            };
            openedQuantity = orderQuantity;
        } else {
            closedQuantity = Math.min(Math.abs(currentSignedQuantity), orderQuantity);
            realizedPnl = Math.sign(currentSignedQuantity) *
                (executionPrice - currentAverage) * closedQuantity;

            const remainingExisting = Math.abs(currentSignedQuantity) - closedQuantity;
            const remainingOrder = orderQuantity - closedQuantity;

            if (remainingExisting > QUANTITY_EPSILON) {
                this.position = {
                    signedQuantity: Math.sign(currentSignedQuantity) * remainingExisting,
                    averageEntryPrice: currentAverage
                };
            } else if (remainingOrder > QUANTITY_EPSILON) {
                this.position = {
                    signedQuantity: orderSign * remainingOrder,
                    averageEntryPrice: executionPrice
                };
                openedQuantity = remainingOrder;
            } else {
                this.position = {
                    signedQuantity: 0,
                    averageEntryPrice: 0
                };
            }
        }

        if (Math.abs(this.position.signedQuantity) <= QUANTITY_EPSILON) {
            this.position = {
                signedQuantity: 0,
                averageEntryPrice: 0
            };
        }

        this.balance += realizedPnl;
        this.realizedPnl += realizedPnl;
        this.lastPrice = executionPrice;

        return {
            symbol: this.symbol,
            orderSide: orderSign > 0 ? "BUY" : "SELL",
            executedQuantity: orderQuantity,
            executedPrice: executionPrice,
            closedQuantity,
            openedQuantity,
            realizedPnlThisExecution: realizedPnl,
            ...this.snapshot()
        };
    }

    mark(price) {
        this.lastPrice = requirePositiveFinite(price, "price");
        return this.snapshot();
    }

    getUnrealizedPnl() {
        if (this.position.signedQuantity === 0 || this.lastPrice === null) {
            return 0;
        }

        return this.position.signedQuantity *
            (this.lastPrice - this.position.averageEntryPrice);
    }

    snapshot() {
        const signedQuantity = this.position.signedQuantity;
        const quantity = Math.abs(signedQuantity);
        const unrealizedPnl = this.getUnrealizedPnl();

        return {
            symbol: this.symbol,
            accountCurrency: this.accountCurrency,
            balance: this.balance,
            realizedPnl: this.realizedPnl,
            unrealizedPnl,
            equity: this.balance + unrealizedPnl,
            markPrice: this.lastPrice,
            position: {
                side: signedQuantity > 0 ? "LONG" : signedQuantity < 0 ? "SHORT" : "FLAT",
                quantity,
                signedQuantity,
                averageEntryPrice: quantity > 0 ? this.position.averageEntryPrice : null
            }
        };
    }
}

module.exports = ForexNettingLedger;
