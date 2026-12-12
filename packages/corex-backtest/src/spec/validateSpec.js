"use strict";

const { BacktestError } = require("../contracts/BacktestError");

function invalid(message, details) {
  throw new BacktestError("SPEC_INVALID", message, { retryable: false, details });
}

function validateSpec(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) invalid("Backtest spec must be an object");
  if (!input.strategy || typeof input.strategy !== "object") invalid("strategy is required");
  if (!input.strategy.id) invalid("strategy.id is required");
  if (!input.strategy.sourceHash && !input.strategy.versionId) invalid("A pinned strategy sourceHash or versionId is required");
  if (input.strategy.sourceHash && !/^[a-f0-9]{64}$/i.test(input.strategy.sourceHash)) invalid("strategy.sourceHash must be a SHA-256 hex digest");
  if (!input.market || typeof input.market.symbol !== "string" || !input.market.symbol.trim()) invalid("market.symbol is required");
  if (typeof input.market.timeframe !== "string" || !input.market.timeframe.trim()) invalid("market.timeframe is required");
  if (!Number.isFinite(input.market.barsPerYear) || input.market.barsPerYear <= 0) invalid("market.barsPerYear must be a positive annualisation assumption");
  if (!input.data || !["dataset", "provider"].includes(input.data.kind)) invalid("data.kind must be dataset or provider");
  if (input.data.kind === "dataset" && (!input.data.datasetRef || !input.data.datasetRef.id || !input.data.datasetRef.contentHash)) invalid("Dataset jobs must pin dataset id and content hash");
  if (input.data.kind === "provider") {
    const provider = input.data.provider;
    if (!provider || !provider.providerId) invalid("Provider data requires providerId");
    if (!provider.connectionId) invalid("Provider data requires connectionId");
    if (!provider.settingsVersion) invalid("Provider data requires settingsVersion");
    if (!provider.options || typeof provider.options !== "object" || Array.isArray(provider.options)) invalid("Provider data requires an options object");
    if (!/^[a-f0-9]{64}$/i.test(provider.settingsHash || "")) invalid("Provider settings must include a resolved SHA-256 settingsHash");
  }
  if (!input.account || !Number.isFinite(input.account.initialCapital) || input.account.initialCapital <= 0) invalid("account.initialCapital must be positive");
  if (input.account.leverage !== undefined && (!Number.isFinite(input.account.leverage) || input.account.leverage <= 0)) invalid("account.leverage must be positive when supplied");
  if (!input.costs || !["commissionPct", "slippageBps", "spread"].every((k) => Number.isFinite(input.costs[k]) && input.costs[k] >= 0)) invalid("All costs must be finite non-negative numbers");
  if (input.costs.commissionPct > 1) invalid("commissionPct must be a fraction between 0 and 1");
  if (input.protections !== undefined) {
    if (!input.protections || typeof input.protections !== "object" || Array.isArray(input.protections)) {
      invalid("protections must be an object when supplied");
    }
    const unknown = Object.keys(input.protections).filter((key) => !["stopLossPct", "takeProfitPct"].includes(key));
    if (unknown.length) invalid(`Unsupported protection keys: ${unknown.join(", ")}`);
    for (const key of ["stopLossPct", "takeProfitPct"]) {
      const value = input.protections[key];
      if (value !== undefined && (!Number.isFinite(value) || value < 0 || value > 100)) {
        invalid(`${key} must be a percentage between 0 and 100`);
      }
    }
  }
  if (!input.limits || !Number.isInteger(input.limits.maxBars) || input.limits.maxBars < 1) invalid("limits.maxBars must be a positive integer");
  if (!Number.isInteger(input.limits.maxBytes) || input.limits.maxBytes < 1) invalid("limits.maxBytes must be a positive integer");
  if (!Number.isInteger(input.limits.batchSize) || input.limits.batchSize < 1) invalid("limits.batchSize must be a positive integer");
  if (!Number.isFinite(input.limits.barBudgetMs) || input.limits.barBudgetMs <= 0) invalid("limits.barBudgetMs must be positive");
  if (!Number.isInteger(input.limits.barBudgetStrikes) || input.limits.barBudgetStrikes < 1) invalid("limits.barBudgetStrikes must be a positive integer");
  if (input.data.range) {
    const start = Date.parse(input.data.range.start);
    const end = Date.parse(input.data.range.end);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) invalid("data.range must contain a valid start before end");
  }
  return true;
}

module.exports = { validateSpec };
