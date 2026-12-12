"use strict";

const { BrokerContract, UnsupportedOperationError, STANDARD_METRICS_SHAPE, TRADE_RECORD_SHAPE, ACCOUNT_SNAPSHOT_SHAPE, ORDER_RESULT_SHAPE, STANDARD_ORDER_PAYLOAD } = require("./src/base/BrokerContract");
const BaseBroker = require("./src/base/BaseBroker");
const BacktestDriver = require("./src/drivers/BacktestDriver");
const CoreXPaperDriver = require("./src/drivers/CoreXPaperDriver");
const MetaApiDriver = require("./src/drivers/MetaApiDriver");
const MetaApiConnector = require("./src/connectors/MetaApiConnector");
const RuntimeBrokerFactory = require("./src/RuntimeBrokerFactory");
const SharedFillSim = require("./src/utils/SharedFillSim");
const SymbolNormalizer = require("./src/utils/SymbolNormalizer");
const { resolveInstrument, toProviderSymbol } = require("./src/utils/Instruments");
const DataPaginationLayer = require("./src/utils/DataPaginationLayer");

module.exports = {
    BrokerContract,
    BaseBroker,
    UnsupportedOperationError,
    BacktestDriver,
    CoreXPaperDriver,
    MetaApiDriver,
    MetaApiConnector,
    RuntimeBrokerFactory,
    SharedFillSim,
    SymbolNormalizer,
    resolveInstrument,
    toProviderSymbol,
    DataPaginationLayer,
    STANDARD_METRICS_SHAPE,
    TRADE_RECORD_SHAPE,
    ACCOUNT_SNAPSHOT_SHAPE,
    ORDER_RESULT_SHAPE,
    STANDARD_ORDER_PAYLOAD,
    BacktestBroker: BacktestDriver,
    PaperBroker: CoreXPaperDriver,
    LiveBroker: MetaApiDriver,
};
