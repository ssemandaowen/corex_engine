"use strict";

const { createHash } = require("node:crypto");

function canonicalize(value) {
  if (value === null || typeof value !== "object") {
    if (typeof value === "number" && !Number.isFinite(value)) throw new TypeError("Non-finite numbers cannot be canonicalised");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((key) => `${JSON.stringify(key)}:${canonicalize(value[key])}`).join(",")}}`;
}

function hashSpec(spec) {
  return createHash("sha256").update(canonicalize(spec)).digest("hex");
}

module.exports = { canonicalize, hashSpec };
