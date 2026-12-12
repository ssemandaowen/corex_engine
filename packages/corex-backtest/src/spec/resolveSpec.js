"use strict";

const { BacktestError } = require("../contracts/BacktestError");
const { validateSpec } = require("./validateSpec");
const { hashSpec } = require("./canonicalize");
const { resolveProviderSettings } = require("../contracts/ProviderSettings");

function cloneJson(value) {
  try { return JSON.parse(JSON.stringify(value)); }
  catch (cause) { throw new BacktestError("SPEC_INVALID", "Spec must be JSON-serialisable", { cause, retryable: false }); }
}

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

function resolveSpec(input) {
  const spec = cloneJson(input);
  delete spec.idempotencyKey;
  if (spec.data && spec.data.kind === "provider") {
    spec.data.provider = resolveProviderSettings(spec.data.provider);
  }
  spec.specVersion = 1;
  validateSpec(spec);
  const idempotencyKey = hashSpec(spec);
  spec.idempotencyKey = idempotencyKey;
  return deepFreeze(spec);
}

module.exports = { resolveSpec };
