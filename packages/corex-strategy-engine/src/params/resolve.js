"use strict";

const { normalizeSchema } = require("./spec");
const { validateValue, validateSchema } = require("./validate");
const { PARAMETER_DIALECT } = require("./spec");

const PARAMETER_RESOLUTION_ORDER = Object.freeze(["default", "saved", "override"]);

function clone(value) {
    if (value && typeof value === "object") {
        try { return JSON.parse(JSON.stringify(value)); } catch { return value; }
    }
    return value;
}

function resolve(schema, saved = {}, overrides = {}) {
    const specs = normalizeSchema(schema);
    const params = {};
    const provenance = {};
    const errors = [];
    const warnings = [];

    const schemaErrors = validateSchema(schema);
    if (schemaErrors.length) {
        return {
            params,
            provenance,
            errors: schemaErrors,
            warnings,
            dialectVersion: PARAMETER_DIALECT.version,
            resolutionOrder: [...PARAMETER_RESOLUTION_ORDER]
        };
    }

    const applyDefaults = () => {
        for (const [key, spec] of Object.entries(specs)) {
            if (spec.default !== undefined) {
                params[key] = clone(spec.default);
                provenance[key] = "default";
            }
        }
    };

    const apply = (source, label) => {
        if (!source || typeof source !== "object" || Array.isArray(source)) return;
        for (const [key, raw] of Object.entries(source)) {
            const spec = specs[key];
            if (!spec) {
                const entry = {
                    code: label === "override" ? "PARAM_UNKNOWN" : "PARAM_STALE",
                    key,
                    message: label === "override"
                        ? `Unknown parameter '${key}' is not defined by this strategy`
                        : `Stored parameter '${key}' is no longer defined by this strategy and was dropped`
                };
                (label === "override" ? errors : warnings).push(entry);
                if (label === "saved") provenance[key] = "stale-dropped";
                continue;
            }
            const result = validateValue(spec, raw, { key, mode: "patch" });
            if (!result.valid) {
                errors.push({ ...result.error.errors[0], source: label });
                continue;
            }
            params[key] = result.value;
            provenance[key] = label;
            if (result.value !== raw) {
                warnings.push({
                    code: "PARAM_NORMALIZED",
                    key,
                    message: `Parameter '${key}' was normalized from ${typeof raw} to ${typeof result.value}`,
                    source: label,
                    from: raw,
                    to: result.value
                });
            }
        }
    };

    for (const sourceName of PARAMETER_RESOLUTION_ORDER) {
        if (sourceName === "default") applyDefaults();
        else apply(sourceName === "saved" ? saved : overrides, sourceName);
    }

    for (const [key, spec] of Object.entries(specs)) {
        if (spec.required && (params[key] === undefined || params[key] === null)) {
            errors.push({
                code: "PARAM_REQUIRED",
                key,
                message: `Parameter '${key}' is required`
            });
        }
    }

    return { params, provenance, errors, warnings, dialectVersion: PARAMETER_DIALECT.version, resolutionOrder: [...PARAMETER_RESOLUTION_ORDER] };
}

module.exports = { resolve, PARAMETER_RESOLUTION_ORDER };
