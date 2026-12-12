"use strict";

const crypto = require("crypto");
const {
    Decimal,
    createInstrument,
    assertInstrumentQuantity,
    assertInstrumentPrice,
    createPostedJournal,
} = require("../../../../packages/corex-accounting");
const { resolveInstrument: resolveKnownInstrument } = require("../../../../packages/corex-broker-contract/src/utils/Instruments");
const { createAccountingPostgresRepository } = require("../postgres/repository");
const { createAccountingExecutionInboxRepository } = require("../postgres/executionInboxRepository");

function digest(value, length = 32) {
    return crypto.createHash("sha256").update(String(value), "utf8").digest("hex").slice(0, length);
}

function deterministicId(prefix, value) {
    return prefix + "_" + digest(value, 40);
}

function normalizeTimestamp(value, fallback) {
    if (value instanceof Date) return value.toISOString();
    if (typeof value === "number" || (typeof value === "string" && /^\d{10,13}$/.test(value))) {
        const numeric = Number(value);
        return new Date(numeric < 1e12 ? numeric * 1000 : numeric).toISOString();
    }
    if (typeof value === "string" && Number.isFinite(Date.parse(value))) return new Date(value).toISOString();
    return fallback().toISOString();
}

function decimalString(value, field) {
    if (value === undefined || value === null || value === "") throw new Error(field + "_REQUIRED");
    try {
        const decimal = new Decimal(String(value));
        if (!decimal.isFinite() || decimal.isNegative()) throw new Error(field + "_INVALID");
        return decimal.toFixed();
    } catch (_) {
        throw new Error(field + "_INVALID");
    }
}

function resolveAccountingInstrument(event) {
    if (event.instrument && typeof event.instrument === "object") {
        return createInstrument(event.instrument);
    }
    const known = resolveKnownInstrument(event.symbol);
    if (known.assetClass === "fx" && known.base && known.quote) {
        return createInstrument({
            instrumentId: "fx:" + known.canonical,
            symbol: known.canonical,
            assetClass: "FX",
            baseCurrency: known.base,
            quoteCurrency: known.quote,
            settlementCurrency: known.quote,
            quantityPrecision: 8,
            pricePrecision: 8,
            contractSize: "1",
        });
    }
    if (known.assetClass === "crypto" && known.base && known.quote) {
        return createInstrument({
            instrumentId: "crypto:" + known.canonical,
            symbol: known.canonical,
            assetClass: "CRYPTO",
            settlementCurrency: known.quote,
            quantityPrecision: 8,
            pricePrecision: 8,
        });
    }
    throw new Error("ACCOUNTING_INSTRUMENT_METADATA_REQUIRED");
}

function normalizeFillEvent(raw, clock) {
    if (!raw || typeof raw !== "object") throw new Error("ACCOUNTING_FILL_INVALID");
    const mode = String(raw.mode || raw.environment || "").toUpperCase();
    if (mode !== "LIVE" && mode !== "PAPER") throw new Error("ACCOUNTING_MODE_UNSUPPORTED");
    const sourceSystem = mode === "PAPER" ? "PAPER" : "BROKER";
    const userId = String(raw.userId || "").trim();
    const tradingAccountId = String(raw.tradingAccountId || raw.accountId || "").trim();
    const sourceEventId = String(raw.executionId || raw.fillId || "").trim();
    if (!userId || !tradingAccountId) throw new Error("ACCOUNTING_ACCOUNT_SCOPE_REQUIRED");
    if (!sourceEventId) throw new Error("ACCOUNTING_EXECUTION_ID_REQUIRED");
    const side = String(raw.side || "").toUpperCase();
    if (side !== "BUY" && side !== "SELL") throw new Error("ACCOUNTING_FILL_SIDE_INVALID");
    const quantity = decimalString(raw.quantity ?? raw.filledQuantity, "ACCOUNTING_FILL_QUANTITY");
    const price = decimalString(raw.price ?? raw.fillPrice, "ACCOUNTING_FILL_PRICE");
    if (new Decimal(quantity).isZero() || new Decimal(price).isZero()) throw new Error("ACCOUNTING_FILL_VALUE_INVALID");
    const commission = decimalString(raw.commission ?? "0", "ACCOUNTING_FILL_COMMISSION");
    const receivedAt = clock().toISOString();
    return Object.freeze({
        schemaVersion: 1,
        userId,
        tradingAccountId,
        mode,
        sourceSystem,
        sourceEventId,
        executionId: sourceEventId,
        orderId: raw.orderId ? String(raw.orderId) : sourceEventId,
        runtimeId: raw.runtimeId ? String(raw.runtimeId) : null,
        symbol: String(raw.symbol || "").trim().toUpperCase(),
        side,
        quantity,
        price,
        commission,
        commissionCurrency: raw.commissionCurrency ? String(raw.commissionCurrency).toUpperCase() : null,
        accountCurrency: raw.accountCurrency ? String(raw.accountCurrency).toUpperCase() : null,
        reportingCurrency: raw.reportingCurrency ? String(raw.reportingCurrency).toUpperCase() : null,
        initialCash: raw.initialCash === undefined || raw.initialCash === null ? null : decimalString(raw.initialCash, "ACCOUNTING_INITIAL_CASH"),
        instrument: raw.instrument && typeof raw.instrument === "object" ? raw.instrument : null,
        sourceConnectionId: raw.sourceConnectionId ? String(raw.sourceConnectionId) : null,
        sourceSettingsVersion: Number.isInteger(raw.sourceSettingsVersion) ? raw.sourceSettingsVersion : null,
        eventTime: normalizeTimestamp(raw.timestamp ?? raw.eventTime, clock),
        receivedAt,
    });
}

function buildAccounts(bookId, instrument, quoteCurrency, commissionCurrency, accountCurrency) {
    const baseIsCurrency = instrument.assetClass === "FX";
    const baseCurrency = baseIsCurrency ? instrument.baseCurrency : null;
    const baseAssetId = baseIsCurrency ? null : "INSTRUMENT:" + instrument.instrumentId;
    const accounts = [];
    const accountMap = {};

    function add(role, type, category, denomination, name, instrumentId = null) {
        const key = denomination.currency ? "CURRENCY:" + denomination.currency : "ASSET:" + denomination.assetId;
        const id = deterministicId("la", bookId + "|" + role + "|" + key + "|" + (instrumentId || ""));
        if (!accounts.some((item) => item.ledgerAccountId === id)) {
            accounts.push({
                ledgerAccountId: id,
                bookId,
                type,
                category,
                name,
                ...(denomination.currency ? { currency: denomination.currency } : { assetId: denomination.assetId }),
                ...(instrumentId ? { instrumentId } : {}),
            });
        }
        accountMap[role] = id;
    }

    const baseDenomination = baseIsCurrency ? { currency: baseCurrency } : { assetId: baseAssetId };
    const quoteDenomination = { currency: quoteCurrency };
    add("inventory", "ASSET", "INVENTORY", baseDenomination, instrument.symbol + " inventory", instrument.instrumentId);
    add("baseClearing", "ASSET", "CLEARING", baseDenomination, instrument.symbol + " base clearing");
    add("quoteClearing", "ASSET", "CLEARING", quoteDenomination, instrument.symbol + " quote clearing");
    add("cashQuote", "ASSET", "CASH", quoteDenomination, quoteCurrency + " cash");
    add("feesQuote", "EXPENSE", "FEES", quoteDenomination, quoteCurrency + " trading fees");
    add("cashAccount", "ASSET", "CASH", { currency: accountCurrency }, accountCurrency + " account cash");
    add("openingEquity", "EQUITY", "EQUITY", { currency: accountCurrency }, accountCurrency + " opening equity");
    if (commissionCurrency && commissionCurrency !== quoteCurrency) {
        add("cashCommission", "ASSET", "CASH", { currency: commissionCurrency }, commissionCurrency + " fee cash");
        add("feesCommission", "EXPENSE", "FEES", { currency: commissionCurrency }, commissionCurrency + " trading fees");
    } else {
        accountMap.cashCommission = accountMap.cashQuote;
        accountMap.feesCommission = accountMap.feesQuote;
    }
    return { accounts, accountMap, baseDenomination, quoteDenomination };
}

function createAccountingExecutionAdapter(options = {}) {
    const repository = options.repository || createAccountingPostgresRepository(options);
    const inbox = options.inbox || createAccountingExecutionInboxRepository(options);
    const clock = options.clock || (() => new Date());
    const instrumentResolver = options.instrumentResolver || resolveAccountingInstrument;
    const logger = options.logger || { info() {}, warn() {}, error() {} };
    const pollIntervalMs = Math.max(1000, Number(options.pollIntervalMs) || 5000);
    const autoDrainOnEnqueue = options.autoDrainOnEnqueue !== false;
    let timer = null;
    let drainPromise = null;

    async function ensureBook(event, instrument) {
        const reportingCurrency = event.reportingCurrency || event.accountCurrency || "USD";
        const bookId = deterministicId("lb", event.tradingAccountId + "|" + event.mode);
        return repository.ensureBook({
            bookId,
            userId: event.userId,
            tradingAccountId: event.tradingAccountId,
            mode: event.mode,
            reportingCurrency,
            functionalCurrency: event.accountCurrency || reportingCurrency,
        });
    }

    async function ensureInstrumentChart(book, instrument, event) {
        const quoteCurrency = instrument.assetClass === "FX" ? instrument.quoteCurrency : instrument.settlementCurrency;
        if (!quoteCurrency) throw new Error("ACCOUNTING_INSTRUMENT_SETTLEMENT_CURRENCY_REQUIRED");
        const accountCurrency = event.accountCurrency || book.functionalCurrency;
        if (event.mode === "LIVE" && !new Decimal(event.commission).isZero() && !event.commissionCurrency) {
            throw new Error("ACCOUNTING_COMMISSION_CURRENCY_REQUIRED");
        }
        const commissionCurrency = event.commissionCurrency || quoteCurrency;
        const chart = buildAccounts(book.bookId, instrument, quoteCurrency, commissionCurrency, accountCurrency);
        await repository.ensureChart(chart.accounts);
        return { ...chart, quoteCurrency, commissionCurrency, accountCurrency };
    }

    async function postOpeningBalance(event, book, chart) {
        if (event.mode !== "PAPER" || !event.initialCash || new Decimal(event.initialCash).isZero()) return null;
        const amount = event.initialCash;
        const sourceEventId = "paper-opening:" + event.tradingAccountId + ":" + event.mode;
        const journalId = deterministicId("jr", book.bookId + "|" + sourceEventId);
        const journal = createPostedJournal({
            book,
            eventType: "OPENING_BALANCE",
            source: { system: "PAPER", eventId: sourceEventId },
            eventTime: event.eventTime,
            receivedAt: event.receivedAt,
            idempotencyKey: deterministicId("ik", book.bookId + "|" + sourceEventId),
            lines: [
                { journalLineId: journalId + ".1", ledgerAccountId: chart.accountMap.cashAccount, direction: "DEBIT", amount, currency: chart.accountCurrency },
                { journalLineId: journalId + ".2", ledgerAccountId: chart.accountMap.openingEquity, direction: "CREDIT", amount, currency: chart.accountCurrency },
            ],
        }, { journalId, postedAt: clock().toISOString() });
        return repository.insert(journal);
    }

    async function postFill(event) {
        const instrument = instrumentResolver(event);
        const quantity = assertInstrumentQuantity(event.quantity, instrument);
        const price = assertInstrumentPrice(event.price, instrument);
        const book = await ensureBook(event, instrument);
        const chart = await ensureInstrumentChart(book, instrument, event);
        await postOpeningBalance(event, book, chart);

        const notional = new Decimal(quantity).mul(price).toFixed();
        const fee = event.commission;
        const feeCurrency = chart.commissionCurrency;
        const isBuy = event.side === "BUY";
        const baseAmount = quantity;
        const quoteAmount = notional;
        const baseDirection = isBuy ? "DEBIT" : "CREDIT";
        const baseClearingDirection = isBuy ? "CREDIT" : "DEBIT";
        const quoteDirection = isBuy ? "CREDIT" : "DEBIT";
        const quoteClearingDirection = isBuy ? "DEBIT" : "CREDIT";
        const baseLine = {
            ledgerAccountId: chart.accountMap.inventory,
            direction: baseDirection,
            amount: baseAmount,
            quantity,
            unitPrice: price,
            ...(chart.baseDenomination.currency
                ? { currency: chart.baseDenomination.currency }
                : { assetId: chart.baseDenomination.assetId }),
            description: event.symbol + " inventory execution",
        };
        const baseClearingLine = {
            ledgerAccountId: chart.accountMap.baseClearing,
            direction: baseClearingDirection,
            amount: baseAmount,
            ...(chart.baseDenomination.currency
                ? { currency: chart.baseDenomination.currency }
                : { assetId: chart.baseDenomination.assetId }),
            description: event.symbol + " base settlement clearing",
        };
        const quoteCashLine = {
            ledgerAccountId: chart.accountMap.cashQuote,
            direction: quoteDirection,
            amount: quoteAmount,
            currency: chart.quoteCurrency,
            description: event.symbol + " quote cash settlement",
        };
        const quoteClearingLine = {
            ledgerAccountId: chart.accountMap.quoteClearing,
            direction: quoteClearingDirection,
            amount: quoteAmount,
            currency: chart.quoteCurrency,
            description: event.symbol + " quote settlement clearing",
        };
        const lines = [baseLine, baseClearingLine, quoteCashLine, quoteClearingLine];
        if (!new Decimal(fee).isZero()) {
            lines.push({
                ledgerAccountId: chart.accountMap.feesCommission,
                direction: "DEBIT",
                amount: fee,
                currency: feeCurrency,
                feeCategory: "COMMISSION",
                description: "Execution commission",
            }, {
                ledgerAccountId: chart.accountMap.cashCommission,
                direction: "CREDIT",
                amount: fee,
                currency: feeCurrency,
                description: "Commission cash settlement",
            });
        }

        const journalId = deterministicId("jr", book.bookId + "|" + event.sourceSystem + "|" + event.sourceEventId);
        const identifiedLines = lines.map((line, index) => ({
            ...line,
            journalLineId: journalId + "." + (index + 1),
        }));
        const journal = createPostedJournal({
            book,
            eventType: "TRADE_FILL",
            source: {
                system: event.sourceSystem,
                eventId: event.sourceEventId,
                connectionId: event.sourceConnectionId,
                settingsVersion: event.sourceSettingsVersion,
            },
            eventTime: event.eventTime,
            receivedAt: event.receivedAt,
            orderId: event.orderId,
            executionId: event.executionId,
            idempotencyKey: deterministicId("ik", book.bookId + "|" + event.sourceSystem + "|" + event.sourceEventId),
            lines: identifiedLines,
        }, { journalId, postedAt: clock().toISOString() });
        return repository.insert(journal);
    }

    async function processClaimed(claimed) {
        try {
            const result = await postFill(claimed.payload);
            await inbox.markPosted(claimed.inboxId, result.journal.journalId);
            logger.info("Accounting execution posted", {
                inboxId: claimed.inboxId,
                journalId: result.journal.journalId,
                duplicate: result.duplicate,
            });
            return { status: "POSTED", journalId: result.journal.journalId, duplicate: result.duplicate };
        } catch (error) {
            await inbox.markFailed(claimed.inboxId, error.code || error.message || "ACCOUNTING_POST_FAILED");
            logger.warn("Accounting execution retained for retry", {
                inboxId: claimed.inboxId,
                error: error.code || error.message,
                errorDetails: error.details || null,
                databaseCode: error.cause?.code || null,
                databaseConstraint: error.cause?.constraint || null,
                databaseMessage: error.cause?.message || null,
            });
            return { status: "FAILED_RETRYABLE", code: error.code || error.message };
        }
    }

    async function drainPending(limit = 25) {
        if (drainPromise) return { skipped: true, processed: 0 };
        const operation = (async () => {
            const claimed = await inbox.claimPending(limit);
            const results = [];
            for (const item of claimed) results.push(await processClaimed(item));
            return { skipped: false, processed: results.length, results };
        })();
        drainPromise = operation;
        try {
            return await operation;
        } finally {
            if (drainPromise === operation) drainPromise = null;
        }
    }

    async function handleFill(raw) {
        const event = normalizeFillEvent(raw, clock);
        const queued = await inbox.enqueue(event);
        if (autoDrainOnEnqueue && queued.status !== "POSTED") {
            // The durable inbox is the acknowledgement boundary. Posting can be
            // retried after a process restart without losing the broker fill.
            drainPending(10).catch((error) => logger.error("Accounting inbox drain failed", { error: error.message }));
        }
        return { accepted: true, inboxId: queued.inbox_id, status: queued.status };
    }

    function start() {
        if (timer) return;
        drainPending(50).catch((error) => logger.error("Initial accounting inbox drain failed", { error: error.message }));
        timer = setInterval(() => {
            drainPending(50).catch((error) => logger.error("Accounting inbox drain failed", { error: error.message }));
        }, pollIntervalMs);
        if (typeof timer.unref === "function") timer.unref();
    }

    async function stop() {
        if (timer) clearInterval(timer);
        timer = null;
        if (drainPromise) await drainPromise;
    }

    return Object.freeze({
        handleFill,
        drainPending,
        postFill,
        start,
        stop,
        getStats: () => inbox.getStats(),
    });
}

module.exports = {
    createAccountingExecutionAdapter,
    normalizeFillEvent,
    resolveAccountingInstrument,
    buildAccounts,
};
