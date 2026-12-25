"use strict";

/**
 * corex-accounting — pure accounting domain contracts.
 *
 * This package owns value objects, exact decimal arithmetic, denomination and
 * instrument contracts, ledger-book identity, journal commands, lifecycle rules
 * and idempotency semantics. It intentionally has no PostgreSQL, Express,
 * broker, storage, worker or frontend dependency.
 *
 * A1 scope: contracts and validation.
 * A2 scope: pure posting/reversal use-cases, balance projections and
 * lot/valuation contracts over injected ports.
 *
 * Settlement, durable lot consumption, valuation snapshots, margin and
 * reconciliation are exposed through pure contracts over injected ports.
 */

const errors = require("./src/errors");
const decimal = require("./src/decimal");
const validate = require("./src/validate");
const currency = require("./src/currency");
const identity = require("./src/identity");
const instrument = require("./src/instrument");
const book = require("./src/book");
const idempotency = require("./src/idempotency");
const journal = require("./src/journal");
const lifecycle = require("./src/lifecycle");
const ledgerAccount = require("./src/ledgerAccount");
const posting = require("./src/posting");
const projection = require("./src/projection");
const lots = require("./src/lots");
const settlement = require("./src/settlement");
const valuation = require("./src/valuation");
const accountSnapshot = require("./src/accountSnapshot");
const exposure = require("./src/exposure");
const margin = require("./src/margin");
const funding = require("./src/funding");

module.exports = {
    ...errors,
    ...decimal,
    ...currency,
    ...identity,
    ...instrument,
    ...book,
    ...idempotency,
    ...journal,
    ...lifecycle,
    ...ledgerAccount,
    ...posting,
    ...projection,
    ...lots,
    ...settlement,
    ...valuation,
    ...accountSnapshot,
    ...exposure,
    ...margin,
    ...funding,
    // Value-object helpers are exposed under a namespace to keep the public
    // surface explicit and to avoid name collisions with domain functions.
    validate,
};
