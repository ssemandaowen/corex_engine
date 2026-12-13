"use strict";

const { getStrategyContract } = require("../contract/registry");

function getIndicatorManifest() {
    return getStrategyContract().indicators.types.map((indicator) => ({
        name: indicator.type,
        label: indicator.type,
        kind: "incremental",
        signature: indicator.signature,
        detail: indicator.summary,
        documentation: indicator.documentation,
        insertText: indicator.insertText,
        aliases: [...indicator.aliases],
        cost: indicator.cost,
        version: indicator.version,
        implementationStatus: indicator.implementationStatus,
        divergence: indicator.divergence,
        verificationScope: indicator.verificationScope,
        conformanceTest: indicator.conformanceTest
    }));
}

function getIndicatorNameSet() {
    const names = new Set();
    for (const indicator of getStrategyContract().indicators.types) {
        names.add(indicator.type);
        for (const alias of indicator.aliases) names.add(alias);
    }
    return names;
}

function getIndicatorNameLowerSet() {
    return new Set(Array.from(getIndicatorNameSet(), (name) => String(name).toLowerCase()));
}

function getStrategyManifestPayload() {
    return getStrategyContract();
}

const CONTRACT = getStrategyContract();
const ENTRYPOINT_METHODS = [...CONTRACT.authoring.dataEntrypoints];
const CORE_METHOD_MANIFEST = CONTRACT.editor.members.map((member) => ({
    label: member.name,
    category: member.kind,
    detail: member.summary,
    signature: member.signature,
    documentation: member.semantics,
    insertText: member.editor.snippet || (["method", "helper", "command"].includes(member.kind) ? member.name + "(" : member.name),
    deprecated: member.deprecated,
    replacedBy: member.replacedBy,
    docsAnchor: member.docsAnchor
}));

module.exports = {
    ENTRYPOINT_METHODS,
    CORE_METHOD_MANIFEST,
    getIndicatorManifest,
    getIndicatorNameSet,
    getIndicatorNameLowerSet,
    getStrategyManifestPayload,
    getStrategyContract
};
