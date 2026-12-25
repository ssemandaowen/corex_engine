"use strict";

const MANIFESTS = Object.freeze({
    twelvedata: Object.freeze({
        id: "twelvedata",
        version: "1.0.0",
        axis: "data",
        credentialKeys: Object.freeze(["apiKey"]),
    }),
    metaapi: Object.freeze({
        id: "metaapi",
        version: "1.0.0",
        axis: "execution",
        credentialKeys: Object.freeze(["token"]),
    }),
});

function getManifest(connectorType) {
    return MANIFESTS[String(connectorType || "").trim().toLowerCase()] || null;
}

function listManifests() {
    return Object.values(MANIFESTS);
}

module.exports = { getManifest, listManifests };
