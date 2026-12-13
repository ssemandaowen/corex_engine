"use strict";

require("module-alias/register");

const fs = require("fs");
const path = require("path");
const { getStrategyContract } = require("../packages/corex-strategy-engine");

function writeManifest() {
    const outputPath = path.resolve(__dirname, "../packages/corex-strategy-engine/generated/strategy-api-manifest.json");
    const payload = getStrategyContract();
    fs.mkdirSync(path.dirname(outputPath), { recursive: true });
    fs.writeFileSync(outputPath, JSON.stringify(payload, null, 2) + "\n", "utf8");
    process.stdout.write("[corex] strategy API contract generated -> " + outputPath + "\n");
    process.stdout.write("[corex] API " + payload.apiVersion + " | " + payload.members.length + " members | " + payload.indicators.types.length + " indicators | " + payload.sourceFingerprint + "\n");
}

try {
    writeManifest();
} catch (error) {
    process.stderr.write("[corex] strategy API contract generation failed: " + error.message + "\n");
    process.exitCode = 1;
}
