"use strict";

const acorn = require("acorn");

const SIMPLE_IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/**
 * Only permit a simple JavaScript identifier for generated strategy classes.
 * Parsing the declaration also rejects reserved words that pass the shape check.
 */
function isValidStrategyClassName(value) {
    if (typeof value !== "string" || !SIMPLE_IDENTIFIER.test(value)) {
        return false;
    }

    try {
        acorn.parse(`class ${value} {}`, {
            ecmaVersion: "latest",
            sourceType: "module"
        });
        return true;
    } catch {
        return false;
    }
}

module.exports = isValidStrategyClassName;
