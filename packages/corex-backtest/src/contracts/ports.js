"use strict";

// Ports are documented as contracts, not concrete infrastructure implementations.
const REQUIRED_PORTS = Object.freeze(["strategy", "broker", "report", "progress"]);

function assertPorts(ports, spec) {
  const missing = REQUIRED_PORTS.filter((name) => !ports || !ports[name]);
  if (spec?.data?.kind === "provider" && (!ports || !ports.provider)) missing.push("provider");
  if (spec?.data?.kind === "dataset" && (!ports || !ports.dataset)) missing.push("dataset");
  if (!spec && (!ports || (!ports.dataset && !ports.provider))) missing.push("dataset|provider");
  if (missing.length) {
    const error = new TypeError(`Missing backtest ports: ${missing.join(", ")}`);
    error.code = "BACKTEST_PORTS_MISSING";
    error.missing = missing;
    throw error;
  }
  const contracts = {
    strategy: ["load"],
    broker: ["create"],
    report: ["begin"],
    progress: ["emit"]
  };
  if (spec?.data?.kind === "provider") contracts.provider = ["open"];
  else if (spec?.data?.kind === "dataset") contracts.dataset = ["open"];
  else {
    if (ports.dataset) contracts.dataset = ["open"];
    if (ports.provider) contracts.provider = ["open"];
  }
  if (ports.events) contracts.events = ["publish"];
  for (const [name, methods] of Object.entries(contracts)) {
    for (const method of methods) {
      if (typeof ports[name]?.[method] !== "function") {
        throw new TypeError(`Backtest port ${name} must implement ${method}()`);
      }
    }
  }
  return ports;
}

module.exports = { REQUIRED_PORTS, assertPorts };
