"use strict";

const crypto = require("crypto");
const {
    Decimal,
    createInstrument,
    assertInstrumentQuantity,
    assertInstrumentPrice,
    createPostedJournal,
    projectBalances,
    buildAccountSnapshot,
    evaluateOrderMargin,
    buildLeveragedTradeSettlement,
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

const PAPER_MARGIN_SCHEDULES = Object.freeze({
    FX: Object.freeze({ initialMarginRate: "0.02", maintenanceMarginRate: "0.01", marginScheduleId: "COREX_PAPER_FX_V1" }),
    CRYPTO: Object.freeze({ initialMarginRate: "0.25", maintenanceMarginRate: "0.125", marginScheduleId: "COREX_PAPER_CRYPTO_V1" }),
    EQUITY: Object.freeze({ initialMarginRate: "0.50", maintenanceMarginRate: "0.25", marginScheduleId: "COREX_PAPER_EQUITY_V1" }),
});

function resolveAccountingInstrument(event) {
    const paperMode = String(event.mode || "").toUpperCase() === "PAPER";
    const applyPaperSchedule = (input) => {
        if (!paperMode) return createInstrument(input);
        const schedule = PAPER_MARGIN_SCHEDULES[String(input.assetClass || "").toUpperCase()];
        if (!schedule) return createInstrument(input);
        return createInstrument({
            ...input,
            contractSize: input.contractSize || "1",
            initialMarginRate: input.initialMarginRate || schedule.initialMarginRate,
            maintenanceMarginRate: input.maintenanceMarginRate || schedule.maintenanceMarginRate,
            marginScheduleId: input.marginScheduleId || schedule.marginScheduleId,
            venue: input.venue || "COREX_PAPER_SIMULATED_VENUE",
        });
    };

    if (event.instrument && typeof event.instrument === "object") {
        return applyPaperSchedule(event.instrument);
    }
    const known = resolveKnownInstrument(event.symbol);
    if (known.assetClass === "fx" && known.base && known.quote) {
        return applyPaperSchedule({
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
        return applyPaperSchedule({
            instrumentId: "crypto:" + known.canonical,
            symbol: known.canonical,
            assetClass: "CRYPTO",
            settlementCurrency: known.quote,
            baseAssetId: known.base,
            quantityPrecision: 8,
            pricePrecision: 8,
            contractSize: "1",
        });
    }
    throw new Error("ACCOUNTING_INSTRUMENT_METADATA_REQUIRED");
}

function normalizeFillEvent(raw, clock) {
    if (!raw || typeof raw !== "object") throw new Error("ACCOUNTING_FILL_INVALID");
    const mode = String(raw.mode || raw.environment || "").toUpperCase();
    if (mode !== "LIVE" && mode !== "PAPER" && mode !== "BACKTEST") throw new Error("ACCOUNTING_MODE_UNSUPPORTED");
    const sourceSystem = mode === "PAPER" ? "PAPER" : mode === "BACKTEST" ? "BACKTEST" : "BROKER";
    const userId = String(raw.userId || "").trim();
    const tradingAccountId = String(raw.tradingAccountId || raw.accountId || "").trim();
    const backtestRunId = String(raw.backtestRunId || raw.runId || "").trim();
    const sourceEventId = String(raw.executionId || raw.fillId || "").trim();
    if (!userId) throw new Error("ACCOUNTING_ACCOUNT_SCOPE_REQUIRED");
    if (mode === "BACKTEST") {
        if (!backtestRunId) throw new Error("ACCOUNTING_BACKTEST_RUN_REQUIRED");
    } else if (!tradingAccountId) {
        throw new Error("ACCOUNTING_ACCOUNT_SCOPE_REQUIRED");
    }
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
        tradingAccountId: mode === "BACKTEST" ? null : tradingAccountId,
        backtestRunId: mode === "BACKTEST" ? backtestRunId : null,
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
        positionMode: String(raw.positionMode || "NETTING").toUpperCase(),
        reduceOnly: raw.reduceOnly === true,
        positionId: raw.positionId ? String(raw.positionId) : null,
        lotMethod: raw.lotMethod ? String(raw.lotMethod).toUpperCase() : "FIFO",
        specificLotId: raw.specificLotId ? String(raw.specificLotId) : null,
        feeAllocation: raw.feeAllocation ? String(raw.feeAllocation).toLowerCase() : "expense",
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
    add("realizedPnl", "INCOME", "REALIZED_PNL", quoteDenomination, quoteCurrency + " realized PnL");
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

function buildBaseAccounts(bookId, accountCurrency) {
    const accounts = [];
    const accountMap = {};
    const denominationKey = "CURRENCY:" + accountCurrency;

    function add(role, type, category, name) {
        const ledgerAccountId = deterministicId("la", bookId + "|" + role + "|" + denominationKey + "|");
        accounts.push({
            ledgerAccountId,
            bookId,
            type,
            category,
            name,
            currency: accountCurrency,
        });
        accountMap[role] = ledgerAccountId;
    }

    add("cashAccount", "ASSET", "CASH", accountCurrency + " account cash");
    add("openingEquity", "EQUITY", "EQUITY", accountCurrency + " opening equity");
    return { accounts, accountMap, accountCurrency };
}

function createAccountingExecutionAdapter(options = {}) {
    const repository = options.repository || createAccountingPostgresRepository(options);
    const inbox = options.inbox || createAccountingExecutionInboxRepository(options);
    const clock = options.clock || (() => new Date());
    const instrumentResolver = options.instrumentResolver || resolveAccountingInstrument;
    const logger = options.logger || { info() {}, warn() {}, error() {} };
    const pollIntervalMs = Math.max(1000, Number(options.pollIntervalMs) || 5000);
    const valuationMaxAgeMs = options.valuationMaxAgeMs == null
        ? 120000
        : Number(options.valuationMaxAgeMs);
    if (!Number.isFinite(valuationMaxAgeMs) || valuationMaxAgeMs <= 0) {
        throw new TypeError("ACCOUNTING_VALUATION_MAX_AGE_INVALID");
    }
    const autoDrainOnEnqueue = options.autoDrainOnEnqueue !== false;
    let timer = null;
    let drainPromise = null;
    const pricesByBook = new Map();
    const fxRatesByBook = new Map();

    async function ensureBook(event, instrument) {
        const reportingCurrency = event.reportingCurrency || event.accountCurrency || "USD";
        const scope = event.mode === "BACKTEST"
            ? "BACKTEST:" + event.backtestRunId
            : event.tradingAccountId + "|" + event.mode;
        const bookId = deterministicId("lb", scope);
        return repository.ensureBook({
            bookId,
            userId: event.userId,
            tradingAccountId: event.tradingAccountId || null,
            backtestRunId: event.backtestRunId || null,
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

    async function ensureBaseChart(book, event) {
        const chart = buildBaseAccounts(book.bookId, event.accountCurrency || book.functionalCurrency);
        await repository.ensureChart(chart.accounts);
        return chart;
    }

    async function postOpeningBalance(event, book, chart) {
        if (!["PAPER", "BACKTEST"].includes(event.mode) || !event.initialCash || new Decimal(event.initialCash).isZero()) return null;
        const amount = event.initialCash;
        const sourceEventId = event.mode === "BACKTEST"
            ? "backtest-opening:" + event.backtestRunId
            : "paper-opening:" + event.tradingAccountId + ":" + event.mode;
        const journalId = deterministicId("jr", book.bookId + "|" + sourceEventId);
        const journal = createPostedJournal({
            book,
            eventType: "OPENING_BALANCE",
            source: { system: event.mode, eventId: sourceEventId },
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

    async function getAccountSnapshot({ userId, tradingAccountId, accountId, mode = "PAPER", leverage = "1" } = {}) {
        const resolvedAccountId = String(tradingAccountId || accountId || "").trim();
        const resolvedUserId = String(userId || "").trim();
        const normalizedMode = String(mode || "").toUpperCase();
        if (!resolvedUserId || !resolvedAccountId || !["LIVE", "PAPER"].includes(normalizedMode)) {
            throw new Error("ACCOUNTING_ACCOUNT_SCOPE_REQUIRED");
        }
        const state = await repository.getBookSnapshot({
            userId: resolvedUserId,
            tradingAccountId: resolvedAccountId,
            mode: normalizedMode,
        });
        if (!state) return null;

        const chart = state.chart || [];
        const projection = state.projection || projectBalances({
            bookId: state.book.bookId,
            chart,
            journals: [],
        });
        const persistedPrices = await repository.getPriceObservations?.({ bookId: state.book.bookId }) || [];
        const persistedRates = await repository.getFxRateObservations?.({ bookId: state.book.bookId }) || [];
        const priceMap = new Map(persistedPrices.map((item) => [item.instrumentId, item]));
        for (const item of pricesByBook.get(state.book.bookId)?.values() || []) priceMap.set(item.instrumentId, item);
        const rateMap = new Map(persistedRates.map((item) => [item.baseCurrency + "/" + item.quoteCurrency, item]));
        for (const item of fxRatesByBook.get(state.book.bookId)?.values() || []) rateMap.set(item.baseCurrency + "/" + item.quoteCurrency, item);
        const prices = Array.from(priceMap.values());
        const rates = Array.from(rateMap.values());
        const inventoryAccounts = chart.filter((account) => account.category === "INVENTORY" && account.instrumentId);
        const lotsByInstrument = await Promise.all(inventoryAccounts.map(async (account) => (
            await repository.getLotsForBook?.({ bookId: state.book.bookId, inventoryAccountId: account.ledgerAccountId }) || []
        )));
        const lots = lotsByInstrument.flat();
        const instruments = {};
        for (const account of inventoryAccounts) {
            const symbol = String(account.instrumentId).includes(":")
                ? String(account.instrumentId).slice(String(account.instrumentId).indexOf(":") + 1)
                : String(account.instrumentId);
            try {
                const savedMetadata = priceMap.get(account.instrumentId)?.instrumentMetadata;
                instruments[account.instrumentId] = savedMetadata && Object.keys(savedMetadata).length
                    ? createInstrument(savedMetadata)
                    : instrumentResolver({ symbol, mode: normalizedMode });
            } catch (error) {
                logger.warn("Accounting instrument metadata unavailable for snapshot", {
                    instrumentId: account.instrumentId,
                    error: error.code || error.message,
                });
            }
        }
        const snapshot = buildAccountSnapshot({
            book: state.book,
            projection,
            priceObservations: prices,
            fxRateObservations: rates,
            leverage,
            lots,
            instruments,
            maxObservationAgeMs: valuationMaxAgeMs,
            now: clock(),
        });
        return Object.freeze({
            ...snapshot,
            projectionVersion: state.projectionVersion,
            lastPostedAt: state.lastPostedAt,
        });
    }

    async function postCashMovement({
        userId,
        tradingAccountId,
        mode = "PAPER",
        leverage = "1",
        eventType,
        amount,
        currency,
        reason,
        reference = null,
        idempotencyKey,
    } = {}) {
        const ownerId = String(userId || "").trim();
        const accountId = String(tradingAccountId || "").trim();
        const normalizedMode = String(mode || "").toUpperCase();
        const normalizedType = String(eventType || "").toUpperCase();
        const normalizedCurrency = String(currency || "").trim().toUpperCase();
        const normalizedReason = String(reason || "").trim();
        const normalizedReference = reference == null ? null : String(reference).trim();
        const key = String(idempotencyKey || "").trim();

        if (!ownerId || !accountId || normalizedMode !== "PAPER") {
            throw new Error("ACCOUNTING_ACCOUNT_SCOPE_REQUIRED");
        }
        if (!["DEPOSIT", "WITHDRAWAL"].includes(normalizedType)) {
            throw new Error("ACCOUNTING_CASH_MOVEMENT_TYPE_UNSUPPORTED");
        }
        if (!normalizedCurrency || !normalizedReason || normalizedReason.length > 120) {
            throw new Error("ACCOUNTING_CASH_MOVEMENT_DETAILS_REQUIRED");
        }
        if (normalizedReference && normalizedReference.length > 60) {
            throw new Error("ACCOUNTING_CASH_MOVEMENT_REFERENCE_INVALID");
        }
        if (!key || key.length < 8 || key.length > 200) {
            throw new Error("ACCOUNTING_CASH_MOVEMENT_IDEMPOTENCY_REQUIRED");
        }

        let movementAmount;
        try {
            movementAmount = new Decimal(String(amount));
        } catch (_) {
            throw new Error("ACCOUNTING_CASH_MOVEMENT_AMOUNT_INVALID");
        }
        if (!movementAmount.isFinite() || movementAmount.lessThanOrEqualTo(0)) {
            throw new Error("ACCOUNTING_CASH_MOVEMENT_AMOUNT_INVALID");
        }
        const normalizedAmount = movementAmount.toFixed();

        const state = await repository.getBookSnapshot({
            userId: ownerId,
            tradingAccountId: accountId,
            mode: normalizedMode,
        });
        if (!state?.book) throw new Error("ACCOUNTING_BOOK_NOT_FOUND");
        if (String(state.book.userId || state.book.user_id || ownerId) !== ownerId
            || String(state.book.tradingAccountId || state.book.trading_account_id || accountId) !== accountId
            || String(state.book.mode || normalizedMode).toUpperCase() !== normalizedMode) {
            throw new Error("ACCOUNTING_BOOK_SCOPE_MISMATCH");
        }
        if (String(state.book.functionalCurrency || "").toUpperCase() !== normalizedCurrency) {
            throw new Error("ACCOUNTING_CURRENCY_UNSUPPORTED");
        }

        const chart = state.chart || [];
        const matchingCashAccounts = chart.filter((item) =>
            item.category === "CASH" && String(item.currency || "").toUpperCase() === normalizedCurrency
        );
        // Account-level funding must target the functional cash account, not an
        // instrument-specific quote-currency settlement account. Older books
        // with a single cash account remain compatible.
        const cashAccount = matchingCashAccounts.find((item) =>
            /\baccount cash\b/i.test(String(item.name || ""))
        ) || (matchingCashAccounts.length === 1 ? matchingCashAccounts[0] : null);
        const equityAccount = chart.find((item) =>
            item.category === "EQUITY"
            && String(item.currency || "").toUpperCase() === normalizedCurrency
            && /opening equity/i.test(String(item.name || ""))
        );
        if (!cashAccount || !equityAccount) throw new Error("ACCOUNTING_CASH_CHART_UNAVAILABLE");

        const existingCashMovement = typeof repository.findByIdempotencyKey === "function"
            ? await repository.findByIdempotencyKey(state.book.bookId, key)
            : null;

        if (normalizedType === "WITHDRAWAL" && !existingCashMovement) {
            const snapshot = await getAccountSnapshot({
                userId: ownerId,
                tradingAccountId: accountId,
                mode: normalizedMode,
                leverage: String(leverage || "1"),
            });
            // Withdrawals debit the functional account-cash ledger selected
            // above. cashByCurrency is a net of every cash ledger in the book;
            // it may be negative while leveraged inventory has positive market
            // value, so it is not the available balance of this funding ledger.
            const cashLedgerProjection = (state.projection?.accounts || []).find((item) =>
                item.ledgerAccountId === cashAccount.ledgerAccountId
            );
            const accountCashBalance = new Decimal(String(cashLedgerProjection?.naturalBalance || "0"));
            if (movementAmount.greaterThan(accountCashBalance)) {
                throw new Error("ACCOUNTING_WITHDRAWAL_EXCEEDS_CASH");
            }
            if (snapshot?.equity == null || snapshot?.usedMargin == null) {
                throw new Error("ACCOUNTING_VALUATION_UNAVAILABLE");
            }
            const equityAfterWithdrawal = new Decimal(snapshot.equity).minus(movementAmount);
            if (equityAfterWithdrawal.lessThan(new Decimal(snapshot.usedMargin))) {
                throw new Error("ACCOUNTING_WITHDRAWAL_EXCEEDS_AVAILABLE_MARGIN");
            }
        }

        const now = clock().toISOString();
        // The event time is part of the economic-content hash. Reuse the
        // original event time on a retry so the same cash movement remains
        // idempotent even when its HTTP request is delivered again later.
        const eventTime = existingCashMovement?.eventTime || now;
        const sourceEventId = "cash-" + digest(key, 48);
        const description = normalizedReference
            ? normalizedReason + " (ref: " + normalizedReference + ")"
            : normalizedReason;
        const debitAccount = normalizedType === "DEPOSIT" ? cashAccount : equityAccount;
        const creditAccount = normalizedType === "DEPOSIT" ? equityAccount : cashAccount;
        const journalId = deterministicId("jr", state.book.bookId + "|cash-movement|" + key);
        const journal = createPostedJournal({
            book: state.book,
            eventType: normalizedType,
            source: { system: "COREX", eventId: sourceEventId },
            eventTime,
            receivedAt: now,
            idempotencyKey: key,
            traceId: normalizedReference,
            lines: [
                {
                    journalLineId: journalId + ".1",
                    ledgerAccountId: debitAccount.ledgerAccountId,
                    direction: "DEBIT",
                    amount: normalizedAmount,
                    currency: normalizedCurrency,
                    description,
                },
                {
                    journalLineId: journalId + ".2",
                    ledgerAccountId: creditAccount.ledgerAccountId,
                    direction: "CREDIT",
                    amount: normalizedAmount,
                    currency: normalizedCurrency,
                    description,
                },
            ],
        }, {
            journalId,
            postedAt: now,
        });
        const stored = await repository.insert(journal);
        const outcome = stored && stored.journal ? stored : { journal: stored || journal, duplicate: false };
        return {
            journalId: outcome.journal.journalId,
            ledgerBookId: state.book.bookId,
            eventType: normalizedType,
            amount: normalizedAmount,
            currency: normalizedCurrency,
            duplicate: outcome.duplicate === true,
            postedAt: outcome.journal.postedAt,
        };
    }

    async function getCashMovements({
        userId,
        tradingAccountId,
        mode = "PAPER",
        limit = 50,
    } = {}) {
        const ownerId = String(userId || "").trim();
        const accountId = String(tradingAccountId || "").trim();
        const normalizedMode = String(mode || "").toUpperCase();
        const safeLimit = Number(limit);
        if (!ownerId || !accountId || normalizedMode !== "PAPER") {
            throw new Error("ACCOUNTING_ACCOUNT_SCOPE_REQUIRED");
        }
        if (!Number.isInteger(safeLimit) || safeLimit < 1 || safeLimit > 100) {
            throw new Error("ACCOUNTING_CASH_HISTORY_LIMIT_INVALID");
        }
        if (typeof repository.listCashMovementsForBook !== "function") {
            throw new Error("ACCOUNTING_CASH_HISTORY_UNAVAILABLE");
        }
        const state = await repository.getBookSnapshot({
            userId: ownerId,
            tradingAccountId: accountId,
            mode: normalizedMode,
        });
        if (!state?.book) throw new Error("ACCOUNTING_BOOK_NOT_FOUND");
        if (String(state.book.userId || state.book.user_id || ownerId) !== ownerId
            || String(state.book.tradingAccountId || state.book.trading_account_id || accountId) !== accountId
            || String(state.book.mode || normalizedMode).toUpperCase() !== normalizedMode) {
            throw new Error("ACCOUNTING_BOOK_SCOPE_MISMATCH");
        }
        const journals = await repository.listCashMovementsForBook({
            bookId: state.book.bookId,
            limit: safeLimit,
        });
        return (journals || []).map((journal) => {
            const line = journal.lines?.[0] || {};
            return {
                journalId: journal.journalId,
                eventType: journal.eventType,
                amount: line.amount || null,
                currency: line.currency || null,
                reason: line.description || null,
                reference: journal.traceId || null,
                eventTime: journal.eventTime,
                postedAt: journal.postedAt,
                sourceEventId: journal.source?.eventId || null,
            };
        });
    }

    async function ensureBacktestRun({
        userId,
        backtestRunId,
        initialCash,
        accountCurrency = "USD",
        reportingCurrency = accountCurrency,
    } = {}) {
        const ownerId = String(userId || "").trim();
        const runId = String(backtestRunId || "").trim();
        if (!ownerId || !runId) throw new Error("ACCOUNTING_BACKTEST_SCOPE_REQUIRED");
        const existingBook = typeof repository.findBookByBacktestRun === "function"
            ? await repository.findBookByBacktestRun(runId)
            : null;
        const eventTime = clock().toISOString();
        const event = {
            userId: ownerId,
            backtestRunId: runId,
            mode: "BACKTEST",
            sourceSystem: "BACKTEST",
            accountCurrency: String(accountCurrency || "USD").toUpperCase(),
            reportingCurrency: String(reportingCurrency || accountCurrency || "USD").toUpperCase(),
            initialCash: decimalString(initialCash ?? "0", "ACCOUNTING_INITIAL_CASH"),
            commission: "0",
            eventTime,
            receivedAt: eventTime,
        };
        const book = await ensureBook(event, null);
        const chart = await ensureBaseChart(book, event);
        if (!existingBook) await postOpeningBalance(event, book, chart);
        return getBacktestSnapshot({ userId: ownerId, backtestRunId: runId });
    }

    async function updateBacktestPriceObservation({
        userId,
        backtestRunId,
        symbol,
        price,
        observedAt,
        source = "BACKTEST",
        status = "FRESH",
        leverage = "1",
    } = {}) {
        const ownerId = String(userId || "").trim();
        const runId = String(backtestRunId || "").trim();
        if (!ownerId || !runId || !symbol || price == null || !source) {
            throw new Error("ACCOUNTING_BACKTEST_PRICE_OBSERVATION_INVALID");
        }
        const state = await repository.getBacktestSnapshot({ userId: ownerId, backtestRunId: runId });
        if (!state?.book) throw new Error("ACCOUNTING_BOOK_NOT_FOUND");
        const instrument = instrumentResolver({ symbol });
        const currency = instrument.assetClass === "FX" ? instrument.quoteCurrency : instrument.settlementCurrency;
        if (!currency) throw new Error("ACCOUNTING_INSTRUMENT_SETTLEMENT_CURRENCY_REQUIRED");
        const observation = {
            instrumentId: instrument.instrumentId,
            price: String(price),
            currency: String(currency).toUpperCase(),
            observedAt: normalizeTimestamp(observedAt, clock),
            source: String(source),
            status: String(status).toUpperCase(),
        };
        const cache = pricesByBook.get(state.book.bookId) || new Map();
        cache.set(observation.instrumentId, observation);
        pricesByBook.set(state.book.bookId, cache);
        return getBacktestSnapshot({ userId: ownerId, backtestRunId: runId, leverage });
    }

    async function getBacktestSnapshot({ userId, backtestRunId, leverage = "1" } = {}) {
        const ownerId = String(userId || "").trim();
        const runId = String(backtestRunId || "").trim();
        if (!ownerId || !runId) throw new Error("ACCOUNTING_BACKTEST_SCOPE_REQUIRED");
        if (typeof repository.getBacktestSnapshot !== "function") return null;
        const state = await repository.getBacktestSnapshot({ userId: ownerId, backtestRunId: runId });
        if (!state) return null;
        const chart = state.chart || [];
        const projection = state.projection || projectBalances({ bookId: state.book.bookId, chart, journals: [] });
        const lots = await Promise.all(chart
            .filter((account) => account.category === "INVENTORY" && account.instrumentId)
            .map(async (account) => await repository.getLotsForBook?.({ bookId: state.book.bookId, inventoryAccountId: account.ledgerAccountId }) || []));
        const snapshot = buildAccountSnapshot({
            book: state.book,
            projection,
            priceObservations: Array.from(pricesByBook.get(state.book.bookId)?.values() || []),
            fxRateObservations: Array.from(fxRatesByBook.get(state.book.bookId)?.values() || []),
            leverage,
            lots: lots.flat(),
        });
        return Object.freeze({
            ...snapshot,
            projectionVersion: state.projectionVersion,
            lastPostedAt: state.lastPostedAt,
        });
    }

    async function evaluateOrderMarginForAccount({
        userId,
        tradingAccountId,
        accountId,
        mode = "PAPER",
        quantity,
        price,
        quoteCurrency,
        symbol,
        side,
        leverage = "1",
    } = {}) {
        const resolvedAccountId = String(tradingAccountId || accountId || "").trim();
        const normalizedMode = String(mode || "").toUpperCase();
        const snapshot = await getAccountSnapshot({
            userId,
            tradingAccountId: resolvedAccountId,
            mode: normalizedMode,
            leverage,
        });
        const instrument = instrumentResolver({ symbol, mode: normalizedMode });
        const state = await repository.getBookSnapshot({
            userId: String(userId || "").trim(),
            tradingAccountId: resolvedAccountId,
            mode: normalizedMode,
        });
        const rates = state ? Array.from(fxRatesByBook.get(state.book.bookId)?.values() || []) : [];
        const inventoryAccount = state?.chart?.find((account) =>
            account.category === "INVENTORY" && account.instrumentId === instrument.instrumentId
        );
        const openLots = state && inventoryAccount
            ? (await repository.getLotsForBook?.({
                bookId: state.book.bookId,
                inventoryAccountId: inventoryAccount.ledgerAccountId,
            }) || [])
            : [];
        return evaluateOrderMargin({
            snapshot,
            instrument,
            quantity,
            price,
            side,
            positionMode: "NETTING",
            openLots,
            fxRateObservations: rates,
            functionalCurrency: snapshot?.functionalCurrency || state?.book?.functionalCurrency,
        });
    }

    async function ensurePaperAccount({
        userId,
        tradingAccountId,
        accountId,
        initialCash,
        accountCurrency = "USD",
        reportingCurrency = accountCurrency,
        instrument,
        symbol,
        leverage = "1",
    } = {}) {
        const resolvedAccountId = String(tradingAccountId || accountId || "").trim();
        const resolvedUserId = String(userId || "").trim();
        if (!resolvedUserId || !resolvedAccountId) throw new Error("ACCOUNTING_ACCOUNT_SCOPE_REQUIRED");
        const eventTime = clock().toISOString();
        const normalizedInstrument = instrument || symbol
            ? instrumentResolver({ instrument, symbol })
            : null;
        const existingBook = await repository.findBookByTradingAccount(resolvedAccountId, "PAPER");
        const normalizedCurrency = String(existingBook?.functionalCurrency || accountCurrency || "USD").toUpperCase();
        const normalizedReportingCurrency = String(existingBook?.reportingCurrency || reportingCurrency || normalizedCurrency).toUpperCase();
        const event = {
            userId: resolvedUserId,
            tradingAccountId: resolvedAccountId,
            mode: "PAPER",
            sourceSystem: "PAPER",
            symbol: normalizedInstrument?.symbol || null,
            accountCurrency: normalizedCurrency,
            reportingCurrency: normalizedReportingCurrency,
            initialCash: decimalString(initialCash ?? "0", "ACCOUNTING_INITIAL_CASH"),
            commission: "0",
            commissionCurrency: normalizedInstrument?.settlementCurrency || normalizedInstrument?.quoteCurrency || null,
            eventTime,
            receivedAt: eventTime,
        };
        const book = await ensureBook(event, normalizedInstrument);
        const chart = normalizedInstrument
            ? await ensureInstrumentChart(book, normalizedInstrument, event)
            : await ensureBaseChart(book, event);
        if (!existingBook) await postOpeningBalance(event, book, chart);
        return getAccountSnapshot({
            userId: resolvedUserId,
            tradingAccountId: resolvedAccountId,
            mode: "PAPER",
            leverage,
        });
    }

    async function updatePriceObservation({
        userId,
        tradingAccountId,
        accountId,
        mode = "PAPER",
        instrumentId,
        price,
        currency,
        observedAt,
        source,
        status = "FRESH",
        leverage = "1",
    } = {}) {
        const resolvedAccountId = String(tradingAccountId || accountId || "").trim();
        const normalizedMode = String(mode || "").toUpperCase();
        const state = await repository.getBookSnapshot({
            userId: String(userId || "").trim(),
            tradingAccountId: resolvedAccountId,
            mode: normalizedMode,
        });
        if (!state) throw new Error("ACCOUNTING_BOOK_NOT_FOUND");
        if (!instrumentId || !currency || !source) throw new Error("ACCOUNTING_PRICE_OBSERVATION_INVALID");
        const observation = {
            instrumentId: String(instrumentId),
            price: price == null ? null : String(price),
            currency: String(currency).toUpperCase(),
            observedAt: normalizeTimestamp(observedAt, clock),
            source: String(source),
            status: String(status).toUpperCase(),
        };
        const cache = pricesByBook.get(state.book.bookId) || new Map();
        cache.set(observation.instrumentId, observation);
        pricesByBook.set(state.book.bookId, cache);

        // Persist the observation and its canonical instrument metadata so a
        // process restart cannot erase the account's last known valuation.
        const symbol = observation.instrumentId.includes(":")
            ? observation.instrumentId.slice(observation.instrumentId.indexOf(":") + 1)
            : observation.instrumentId;
        let instrumentMetadata = {};
        let fxObservation = null;
        try {
            const instrument = instrumentResolver({ symbol, mode: normalizedMode });
            instrumentMetadata = instrument;
            assertInstrumentPrice(observation.price, instrument);
            if (instrument.assetClass === "FX" && instrument.baseCurrency &&
                instrument.quoteCurrency === observation.currency) {
                fxObservation = {
                    baseCurrency: instrument.baseCurrency,
                    quoteCurrency: instrument.quoteCurrency,
                    rate: observation.price,
                    observedAt: observation.observedAt,
                    source: observation.source,
                    status: observation.status,
                };
            }
        } catch (error) {
            if (error.code !== "ACCOUNTING_INSTRUMENT_METADATA_REQUIRED") throw error;
            throw new Error("ACCOUNTING_INSTRUMENT_METADATA_REQUIRED");
        }
        await repository.upsertPriceObservation?.({
            bookId: state.book.bookId,
            instrumentId: observation.instrumentId,
            price: observation.price,
            currency: observation.currency,
            instrumentMetadata,
            observedAt: observation.observedAt,
            receivedAt: clock().toISOString(),
            source: observation.source,
            status: observation.status,
        });
        if (fxObservation) {
            const fxCache = fxRatesByBook.get(state.book.bookId) || new Map();
            fxCache.set(fxObservation.baseCurrency + "/" + fxObservation.quoteCurrency, fxObservation);
            fxRatesByBook.set(state.book.bookId, fxCache);
            await repository.upsertFxRateObservation?.({
                bookId: state.book.bookId,
                ...fxObservation,
                receivedAt: clock().toISOString(),
            });
        }

        return getAccountSnapshot({
            userId,
            tradingAccountId: resolvedAccountId,
            mode,
            leverage,
        });
    }

    async function updateFxRateObservation({
        userId,
        tradingAccountId,
        accountId,
        mode = "PAPER",
        baseCurrency,
        quoteCurrency,
        rate,
        observedAt,
        source,
        status = "FRESH",
        leverage = "1",
    } = {}) {
        const resolvedAccountId = String(tradingAccountId || accountId || "").trim();
        const state = await repository.getBookSnapshot({
            userId: String(userId || "").trim(),
            tradingAccountId: resolvedAccountId,
            mode: String(mode || "").toUpperCase(),
        });
        if (!state) throw new Error("ACCOUNTING_BOOK_NOT_FOUND");
        if (!baseCurrency || !quoteCurrency || !source) throw new Error("ACCOUNTING_FX_OBSERVATION_INVALID");
        const observation = {
            baseCurrency: String(baseCurrency).toUpperCase(),
            quoteCurrency: String(quoteCurrency).toUpperCase(),
            rate: rate == null ? null : String(rate),
            observedAt: normalizeTimestamp(observedAt, clock),
            source: String(source),
            status: String(status).toUpperCase(),
        };
        const cache = fxRatesByBook.get(state.book.bookId) || new Map();
        cache.set(observation.baseCurrency + "/" + observation.quoteCurrency, observation);
        fxRatesByBook.set(state.book.bookId, cache);
        await repository.upsertFxRateObservation?.({
            bookId: state.book.bookId,
            ...observation,
            receivedAt: clock().toISOString(),
        });
        return getAccountSnapshot({
            userId,
            tradingAccountId: resolvedAccountId,
            mode,
            leverage,
        });
    }

    async function postFill(event) {
        const instrument = instrumentResolver(event);
        const quantity = assertInstrumentQuantity(event.quantity, instrument);
        const price = assertInstrumentPrice(event.price, instrument);
        const existingBook = event.mode === "BACKTEST"
            ? await (typeof repository.findBookByBacktestRun === "function"
                ? repository.findBookByBacktestRun(event.backtestRunId)
                : Promise.resolve(null))
            : await repository.findBookByTradingAccount(event.tradingAccountId, event.mode);
        const bookEvent = existingBook
            ? {
                ...event,
                accountCurrency: existingBook.functionalCurrency,
                reportingCurrency: existingBook.reportingCurrency,
            }
            : event;
        const book = await ensureBook(bookEvent, instrument);
        const chart = await ensureInstrumentChart(book, instrument, bookEvent);
        if (!existingBook) await postOpeningBalance(bookEvent, book, chart);

        const inventoryLots = await repository.getLotsForBook?.({
            bookId: book.bookId,
            inventoryAccountId: chart.accountMap.inventory,
        }) || [];
        const settlement = buildLeveragedTradeSettlement({
            instrument,
            side: event.side,
            quantity,
            price,
            commission: event.commission,
            commissionCurrency: event.commissionCurrency || chart.commissionCurrency,
            openLots: inventoryLots,
            positionMode: event.positionMode || "NETTING",
            reduceOnly: event.reduceOnly === true,
            positionId: event.positionId || null,
            lotMethod: event.lotMethod || "FIFO",
            specificLotId: event.specificLotId || null,
            sourceEventId: event.sourceEventId,
            eventTime: event.eventTime,
            accounts: {
                inventoryAccountId: chart.accountMap.inventory,
                positionClearingAccountId: chart.accountMap.baseClearing,
                cashQuoteAccountId: chart.accountMap.cashQuote,
                realizedPnlAccountId: chart.accountMap.realizedPnl,
                feesAccountId: chart.accountMap.feesCommission,
                cashFeeAccountId: chart.accountMap.cashCommission,
            },
            feeAllocation: event.feeAllocation || "expense",
        });

        const journalId = deterministicId("jr", book.bookId + "|" + event.sourceSystem + "|" + event.sourceEventId);
        const identifiedLines = settlement.journalLines.map((line, index) => ({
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
            return { inboxId: claimed.inboxId, status: "POSTED", journalId: result.journal.journalId, duplicate: result.duplicate };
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
            return { inboxId: claimed.inboxId, status: "FAILED_RETRYABLE", code: error.code || error.message };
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
        if (event.mode === "BACKTEST") {
            const posted = await postFill(event);
            return {
                accepted: true,
                status: "POSTED",
                journalId: posted.journal.journalId,
                duplicate: posted.duplicate === true,
                backtestRunId: event.backtestRunId
            };
        }
        const queued = await inbox.enqueue(event);
        if (queued.status === "POSTED") {
            return { accepted: true, inboxId: queued.inbox_id, status: "POSTED" };
        }

        if (autoDrainOnEnqueue) {
            // PAPER simulation must not advance past a fill until its journal
            // and projection have committed. LIVE execution acknowledges durable
            // inbox receipt independently of posting. BACKTEST posts directly to
            // its run-scoped book above and does not use the account inbox.
            const drain = drainPending(10);
            if (event.mode === "PAPER") {
                const drained = await drain;
                const outcome = drained.results?.find((item) => item.inboxId === queued.inbox_id);
                if (outcome?.status === "POSTED") {
                    return {
                        accepted: true,
                        inboxId: queued.inbox_id,
                        status: "POSTED",
                        journalId: outcome.journalId,
                        duplicate: outcome.duplicate,
                    };
                }
                return { accepted: true, inboxId: queued.inbox_id, status: "PENDING" };
            }
            drain.catch((error) => logger.error("Accounting inbox drain failed", { error: error.message }));
        }
        return { accepted: true, inboxId: queued.inbox_id, status: "PENDING" };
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

    async function requestInboxReplay({ inboxId, requestedBy, reason } = {}) {
        if (typeof inbox.requestReplay !== "function") {
            throw new Error("ACCOUNTING_INBOX_REPLAY_UNAVAILABLE");
        }
        return inbox.requestReplay({ inboxId, requestedBy, reason });
    }

    return Object.freeze({
        handleFill,
        drainPending,
        postFill,
        ensurePaperAccount,
        postCashMovement,
        getAccountSnapshot,
        getCashMovements,
        getBacktestSnapshot,
        ensureBacktestRun,
        updateBacktestPriceObservation,
        evaluateOrderMargin: evaluateOrderMarginForAccount,
        updatePriceObservation,
        updateFxRateObservation,
        start,
        stop,
        getStats: () => inbox.getStats(),
        requestInboxReplay,
    });
}

module.exports = {
    createAccountingExecutionAdapter,
    normalizeFillEvent,
    resolveAccountingInstrument,
    buildAccounts,
};
