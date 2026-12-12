"use strict";

const { createHash } = require("node:crypto");
const { BacktestError } = require("./BacktestError");
const { canonicalize } = require("../spec/canonicalize");

const SECRET_KEY = /(?:api.?key|access.?token|refresh.?token|password|passwd|secret|credential|private.?key|client.?secret|authorization|auth.?header|bearer|cookie|session.?token)/i;

function fail(message, details) {
  throw new BacktestError("PROVIDER_CONFIG_INVALID", message, { retryable: false, details });
}

function assertSafeOptions(value, path = "provider.options") {
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertSafeOptions(item, `${path}[${index}]`));
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    if (SECRET_KEY.test(key)) {
      fail("Provider credentials must be resolved by the engine secret vault, not embedded in a backtest request", { path: `${path}.${key}` });
    }
    assertSafeOptions(child, `${path}.${key}`);
  }
}

function resolveProviderSettings(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    fail("Provider settings descriptor is required");
  }
  const providerId = String(input.providerId || "").trim().toLowerCase();
  const connectionId = String(input.connectionId || "").trim();
  const settingsVersion = String(input.settingsVersion || "").trim();
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(providerId)) fail("provider.providerId must be a provider identifier");
  if (!connectionId) fail("provider.connectionId is required");
  if (!settingsVersion) fail("provider.settingsVersion is required");
  const options = input.options === undefined ? {} : input.options;
  if (!options || typeof options !== "object" || Array.isArray(options)) fail("provider.options must be an object");
  assertSafeOptions(options);
  const connectionSettingsHash = String(input.connectionSettingsHash || "").trim().toLowerCase();
  if (connectionSettingsHash && !/^[a-f0-9]{64}$/.test(connectionSettingsHash)) {
    fail("provider.connectionSettingsHash must be a SHA-256 hash");
  }
  let serialized;
  try {
    serialized = JSON.stringify(options);
  } catch (cause) {
    fail("provider.options must be JSON serialisable", { cause: cause.message });
  }
  const settingsHash = createHash("sha256")
    .update(canonicalize({ providerId, connectionId, settingsVersion, connectionSettingsHash: connectionSettingsHash || null, options: JSON.parse(serialized) }))
    .digest("hex");
  return deepFreeze({
    providerId,
    connectionId,
    settingsVersion,
    connectionSettingsHash: connectionSettingsHash || null,
    options: JSON.parse(serialized),
    settingsHash
  });
}

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    Object.values(value).forEach(deepFreeze);
  }
  return value;
}

module.exports = { resolveProviderSettings, assertSafeProviderOptions: assertSafeOptions };
