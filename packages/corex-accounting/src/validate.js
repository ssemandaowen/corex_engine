"use strict";

const { ERROR_CODES, fail } = require("./errors");

function isPlainObject(value) {
    return Object.prototype.toString.call(value) === "[object Object]";
}

function assertPlainObject(value, field) {
    if (!isPlainObject(value)) {
        fail(ERROR_CODES.VALIDATION_FAILED, `${field} must be a plain object.`, { field, value });
    }
    return value;
}

function assertNonEmptyString(value, field, options = {}) {
    const maxLength = options.maxLength === undefined ? 200 : options.maxLength;
    if (typeof value !== "string") {
        fail(ERROR_CODES.VALIDATION_FAILED, `${field} must be a string.`, { field, value });
    }
    const trimmed = value.trim();
    if (!trimmed) {
        fail(ERROR_CODES.VALIDATION_FAILED, `${field} must not be empty.`, { field });
    }
    if (trimmed.length > maxLength) {
        fail(ERROR_CODES.VALIDATION_FAILED, `${field} exceeds ${maxLength} characters.`, { field, length: trimmed.length });
    }
    if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
        fail(ERROR_CODES.VALIDATION_FAILED, `${field} contains control characters.`, { field });
    }
    return trimmed;
}

function assertOptionalString(value, field, options = {}) {
    if (value === undefined || value === null) return null;
    return assertNonEmptyString(value, field, options);
}

function assertEnum(value, allowed, field, code) {
    if (!allowed.includes(value)) {
        fail(code || ERROR_CODES.VALIDATION_FAILED, `${field} must be one of: ${allowed.join(", ")}.`, {
            field,
            value,
            allowed,
        });
    }
    return value;
}

function assertNonNegativeInteger(value, field, options = {}) {
    const max = options.max === undefined ? Number.MAX_SAFE_INTEGER : options.max;
    if (!Number.isInteger(value) || value < 0 || value > max) {
        fail(ERROR_CODES.VALIDATION_FAILED, `${field} must be an integer between 0 and ${max}.`, {
            field,
            value,
            max,
        });
    }
    return value;
}

/**
 * Timestamps cross the domain boundary as ISO-8601 strings. Date instances are
 * accepted only as a convenience for local callers and are converted
 * immediately; they are never stored in the normalized contract.
 */
function normalizeTimestamp(value, field) {
    let date;
    if (value instanceof Date) {
        date = value;
    } else if (typeof value === "string") {
        date = new Date(value);
    } else {
        fail(ERROR_CODES.TIMESTAMP_INVALID, `${field} must be an ISO-8601 string or Date.`, { field, value });
    }
    if (Number.isNaN(date.getTime())) {
        fail(ERROR_CODES.TIMESTAMP_INVALID, `${field} is not a valid timestamp.`, { field, value });
    }
    return date.toISOString();
}

function deepFreeze(value) {
    if (value === null || typeof value !== "object" || Object.isFrozen(value)) return value;
    for (const key of Object.keys(value)) deepFreeze(value[key]);
    return Object.freeze(value);
}

function clone(value) {
    if (value instanceof Date) return new Date(value.getTime());
    if (Array.isArray(value)) return value.map(clone);
    if (value !== null && typeof value === "object") {
        const output = {};
        for (const [key, entry] of Object.entries(value)) output[key] = clone(entry);
        return output;
    }
    return value;
}

module.exports = {
    isPlainObject,
    assertPlainObject,
    assertNonEmptyString,
    assertOptionalString,
    assertEnum,
    assertNonNegativeInteger,
    normalizeTimestamp,
    deepFreeze,
    clone,
};
