"use strict";

const fs = require("fs");
const path = require("path");

const EVIDENCE_STATES = Object.freeze(["unknown", "documented", "observed", "conformance-tested"]);
const STATE_RANK = Object.freeze(Object.fromEntries(EVIDENCE_STATES.map((state, index) => [state, index])));
const REQUIRED_BASELINE_PROVIDER_IDS = Object.freeze([
    "twelvedata", "oanda", "yahoo", "file", "metaapi"
]);

function normalizeVerdictCapability(value) {
    return String(value || "").split("/").map((part) => part.trim().toLowerCase()).join("/");
}

function parseState(value, label, errors) {
    const text = String(value || "").trim();
    const match = text.match(/^(unknown|documented|observed|conformance-tested)(?:\s+\([^)]*\))?$/);
    if (!match || !Object.prototype.hasOwnProperty.call(STATE_RANK, match[1])) {
        errors.push(label + " must be a supported evidence state with an optional parenthetical note");
        return null;
    }
    return match[1];
}

/**
 * Parse only the controlled Verdict table. This is intentionally strict:
 * missing, duplicate or malformed rows make the provider record unusable.
 */
function parseProviderEvidenceRecord(providerId, markdown) {
    const errors = [];
    if (typeof providerId !== "string" || !/^[a-z][a-z0-9_-]*$/.test(providerId)) {
        return { valid: false, errors: ["invalid providerId"], providerId, capabilities: {} };
    }
    if (typeof markdown !== "string" || !markdown.trim()) {
        return { valid: false, errors: ["evidence record is empty"], providerId, capabilities: {} };
    }

    const heading = markdown.match(/^# Provider Evidence Record\s+—\s+`([^\`]+)`\s*$/m);
    if (!heading || heading[1] !== providerId) {
        errors.push("evidence record heading does not match providerId");
    }

    const verdictHeading = markdown.match(/^## 8\. Verdict\s*$/m);
    if (!verdictHeading) {
        errors.push("missing '## 8. Verdict' section");
        return { valid: false, errors, providerId, capabilities: {} };
    }
    const verdictStart = markdown.indexOf("\n", verdictHeading.index) + 1;
    const verdictSection = markdown.slice(verdictStart).split(/^## /m, 1)[0];
    const lines = verdictSection.split(/\r?\n/).filter((line) => line.trim().startsWith("|"));
    if (lines.length < 3) {
        errors.push("Verdict table must contain a header, separator and at least one capability");
        return { valid: false, errors, providerId, capabilities: {} };
    }

    const header = lines[0].split("|").slice(1, -1).map((cell) => cell.trim().toLowerCase());
    if (header.length !== 4 || header[0] !== "capability" ||
        header[1] !== "declared state" || header[2] !== "highest supported state" ||
        header[3] !== "blocker") {
        errors.push("Verdict table columns must be: Capability | Declared state | Highest supported state | Blocker");
    }
    const separator = lines[1].split("|").slice(1, -1).map((cell) => cell.trim());
    if (separator.length !== 4 || separator.some((cell) => !/^:?-{3,}:?$/.test(cell))) {
        errors.push("Verdict table separator row is malformed");
    }

    const capabilities = {};
    for (const line of lines.slice(2)) {
        const cells = line.split("|").slice(1, -1).map((cell) => cell.trim());
        if (cells.length !== 4 || !cells[0]) {
            errors.push("malformed Verdict row: " + line);
            continue;
        }
        const key = normalizeVerdictCapability(cells[0]);
        if (capabilities[key]) {
            errors.push("duplicate Verdict capability: " + cells[0]);
            continue;
        }
        const declaredState = parseState(cells[1], "declared state for " + cells[0], errors);
        const highestSupportedState = parseState(cells[2], "highest supported state for " + cells[0], errors);
        if (declaredState && highestSupportedState && STATE_RANK[declaredState] > STATE_RANK[highestSupportedState]) {
            errors.push("declared state exceeds highest supported state for " + cells[0]);
        }
        capabilities[key] = {
            label: cells[0],
            declaredState,
            highestSupportedState,
            blocker: cells[3]
        };
    }

    if (Object.keys(capabilities).length === 0) errors.push("Verdict table contains no capability rows");
    return { valid: errors.length === 0, errors, providerId, capabilities };
}

function loadProviderEvidenceCatalog(options = {}) {
    const evidenceDir = options.evidenceDir || path.join(__dirname, "..", "evidence");
    let providerIds = options.providerIds;
    const providers = {};
    const errors = [];

    if (!providerIds) {
        try {
            providerIds = fs.readdirSync(evidenceDir)
                .filter((file) => file.endsWith(".md") && !file.startsWith("_") && file !== "README.md")
                .map((file) => file.slice(0, -3))
                .sort();
        } catch (error) {
            return Object.freeze({
                valid: false,
                errors: Object.freeze(["unable to enumerate provider evidence records (" + error.code + ")"]),
                providers: Object.freeze({})
            });
        }
    }

    for (const providerId of providerIds) {
        if (typeof providerId !== "string" || !/^[a-z][a-z0-9_-]*$/.test(providerId)) {
            errors.push("invalid provider evidence filename/id: " + String(providerId));
            continue;
        }
        const filePath = path.join(evidenceDir, providerId + ".md");
        try {
            const markdown = fs.readFileSync(filePath, "utf8");
            const result = parseProviderEvidenceRecord(providerId, markdown);
            providers[providerId] = result;
            for (const error of result.errors) errors.push(providerId + ": " + error);
        } catch (error) {
            errors.push(providerId + ": unable to load evidence record (" + error.code + ")");
        }
    }

    return Object.freeze({
        valid: errors.length === 0 && Object.keys(providers).length === providerIds.length,
        errors: Object.freeze(errors),
        providers: Object.freeze(providers)
    });
}

function validateCapabilityEvidenceBinding(providerId, capability, evidenceCatalog) {
    const errors = [];
    if (!capability || capability.supported !== true) return { valid: true, errors };
    const evidence = capability.evidence;
    const verdictLabel = capability.evidenceCapability;
    if (!evidence || typeof evidence !== "object") {
        return { valid: false, errors: ["supported capability requires an evidence object"] };
    }
    if (typeof verdictLabel !== "string" || !verdictLabel.trim()) {
        errors.push("supported capability requires evidenceCapability matching a Verdict row");
    }
    if (evidence.recordRef !== "evidence/" + providerId + ".md") {
        errors.push("evidence.recordRef must point to the provider's own evidence record");
    }
    if (!Object.prototype.hasOwnProperty.call(STATE_RANK, evidence.state)) {
        errors.push("evidence.state is invalid");
    }

    const providerRecord = evidenceCatalog && evidenceCatalog.providers && evidenceCatalog.providers[providerId];
    if (!providerRecord || !providerRecord.valid) {
        errors.push("provider evidence record is missing or invalid");
    } else if (verdictLabel && Object.prototype.hasOwnProperty.call(STATE_RANK, evidence.state)) {
        const verdict = providerRecord.capabilities[normalizeVerdictCapability(verdictLabel)];
        if (!verdict) {
            errors.push("no matching Verdict row for capability: " + verdictLabel);
        } else {
            if (STATE_RANK[evidence.state] > STATE_RANK[verdict.declaredState]) {
                errors.push("capability evidence state exceeds provider Verdict declared state");
            }
            if (STATE_RANK[evidence.state] > STATE_RANK[verdict.highestSupportedState]) {
                errors.push("capability evidence state exceeds provider Verdict ceiling");
            }
        }
    }

    return { valid: errors.length === 0, errors };
}

function validateProviderEvidenceCatalog(evidenceCatalog) {
    const errors = [];
    if (!evidenceCatalog || typeof evidenceCatalog !== "object" ||
        !evidenceCatalog.providers || typeof evidenceCatalog.providers !== "object") {
        return { valid: false, errors: ["evidence catalog is required"] };
    }
    if (evidenceCatalog.valid !== true) errors.push(...(evidenceCatalog.errors || ["evidence catalog is invalid"]));
    const providerIds = Object.keys(evidenceCatalog.providers);
    for (const providerId of REQUIRED_BASELINE_PROVIDER_IDS) {
        if (!providerIds.includes(providerId)) {
            errors.push(providerId + ": required baseline evidence record is unavailable");
        }
    }
    for (const [providerId, record] of Object.entries(evidenceCatalog.providers)) {
        if (!/^[a-z][a-z0-9_-]*$/.test(providerId)) {
            errors.push("invalid provider ID in evidence catalog: " + providerId);
        }
        if (!record || record.providerId !== providerId || record.valid !== true) {
            errors.push(providerId + ": evidence record is unavailable or invalid");
        }
    }
    return { valid: errors.length === 0, errors };
}

module.exports = {
    REQUIRED_BASELINE_PROVIDER_IDS,
    parseProviderEvidenceRecord,
    loadProviderEvidenceCatalog,
    validateCapabilityEvidenceBinding,
    validateProviderEvidenceCatalog,
    normalizeVerdictCapability
};
