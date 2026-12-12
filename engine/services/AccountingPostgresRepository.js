"use strict";

// Compatibility entry point for early A3 callers. The implementation and all
// persistence behavior are owned by the accounting PostgreSQL adapter.
module.exports = require("../adapters/accounting/postgres/repository");
