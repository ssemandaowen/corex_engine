"use strict";

const { ProviderPluginRegistry } = require("../src/ProviderPluginRegistry");
const { DATA_PROVIDER_PLUGIN_CONTRACT_VERSION } = require("../src/ProviderPluginContract");
const { loadProviderEvidenceCatalog } = require("../src/ProviderEvidenceCatalog");

function descriptor(overrides = {}) {
    return {
        contractVersion: DATA_PROVIDER_PLUGIN_CONTRACT_VERSION,
        id: "twelvedata",
        version: "1.0.0",
        capabilities: {
            historical: {
                supported: true,
                intervals: ["1m", "5m"],
                maxBars: 5000,
                pagination: "time-range",
                evidenceCapability: "candles / rest-range / bar-open-time",
                evidence: { state: "documented", recordRef: "evidence/twelvedata.md" }
            },
            realtime: { supported: false, transport: null },
            replay: { supported: false },
            priceComponents: ["mid"]
        },
        ...overrides
    };
}

function provider(capabilities = { historical: { supported: true }, realtime: { supported: false }, replay: { supported: false } }, extra = {}) {
    return {
        async connect() {},
        async fetchHistory() { return []; },
        getCapabilities() { return capabilities; },
        getStatus() { return { connected: true }; },
        async cleanup() {},
        ...extra
    };
}

describe("ProviderPluginRegistry evidence gates", () => {
    let registry;

    beforeEach(() => {
        registry = new ProviderPluginRegistry({ evidenceCatalog: loadProviderEvidenceCatalog() });
    });

    test("registers and creates only a descriptor backed by its provider evidence", async () => {
        const declared = registry.register(descriptor(), () => provider());
        expect(Object.isFrozen(declared)).toBe(true);
        expect(registry.has("twelvedata")).toBe(true);
        expect(registry.list()).toHaveLength(1);
        const instance = await registry.create("twelvedata", { connectionId: "runtime-scoped" });
        expect(instance.getCapabilities().historical.supported).toBe(true);
    });

    test("registers a manifest automatically for a new evidence-backed provider plugin", () => {
        const fs = require("fs");
        const os = require("os");
        const path = require("path");
        const sourceDir = path.join(__dirname, "..", "evidence");
        const source = fs.readFileSync(path.join(sourceDir, "twelvedata.md"), "utf8");
        const evidenceDir = fs.mkdtempSync(path.join(os.tmpdir(), "corex-provider-manifest-"));
        try {
            for (const file of fs.readdirSync(sourceDir).filter((name) => name.endsWith(".md"))) {
                fs.copyFileSync(path.join(sourceDir, file), path.join(evidenceDir, file));
            }
            fs.writeFileSync(path.join(evidenceDir, "futurefeed.md"), source.replaceAll("twelvedata", "futurefeed"), "utf8");
            const evidenceCatalog = loadProviderEvidenceCatalog({ evidenceDir });
            const dynamicRegistry = new ProviderPluginRegistry({ evidenceCatalog });
            const value = descriptor({
                id: "futurefeed",
                credentialKeys: ["apiKey"],
                capabilities: {
                    historical: {
                        supported: true, intervals: ["1m", "5m"], maxBars: 5000,
                        pagination: "time-range", evidenceCapability: "candles / rest-range / bar-open-time",
                        evidence: { state: "documented", recordRef: "evidence/futurefeed.md" }
                    },
                    realtime: { supported: false, transport: null },
                    replay: { supported: false },
                    priceComponents: ["mid"]
                }
            });
            dynamicRegistry.register(value, () => provider());
            const manifest = require("../src/ProviderManifest").getManifest("futurefeed");
            expect(manifest).toMatchObject({
                id: "futurefeed", axis: "data", credentialKeys: ["apiKey"],
                capabilities: { maxBars: 5000, supportedIntervals: ["1m", "5m"], streaming: false },
                verified: false
            });
        } finally {
            fs.rmSync(evidenceDir, { recursive: true, force: true });
        }
    });

    test("blocks account-connector registration for a can-trade provider without read-only scope", () => {
        const value = descriptor({ sideEffectRisk: "can-trade" });
        expect(() => registry.register(value, () => provider(), {
            accountConnectorSchema: { axis: "data", config: {}, secrets: ["apiKey"], version: "1" }
        })).toThrow(/requires a provider explicitly classified as none or read-only/);
        expect(registry.has("twelvedata")).toBe(false);
    });

    test("rejects supported capabilities with no evidence binding", () => {
        const value = descriptor();
        delete value.capabilities.historical.evidence;
        expect(() => registry.register(value, () => provider())).toThrow(/evidence object/);
        expect(registry.has("twelvedata")).toBe(false);
    });

    test("rejects a declaration above the evidence record's current state", () => {
        const value = descriptor();
        value.capabilities.historical.evidence.state = "conformance-tested";
        expect(() => registry.register(value, () => provider())).toThrow(/exceeds provider Verdict/);
    });

    test("rejects duplicate registrations", () => {
        registry.register(descriptor(), () => provider());
        expect(() => registry.register(descriptor(), () => provider())).toThrow(/already registered/);
    });

    test("validates the created instance and cleans up a nonconforming adapter", async () => {
        let cleaned = false;
        registry.register(descriptor(), () => provider(
            { historical: { supported: false }, realtime: { supported: false }, replay: { supported: false } },
            { async cleanup() { cleaned = true; } }
        ));
        await expect(registry.create("twelvedata")).rejects.toThrow(/runtime capabilities contradict historical/);
        expect(cleaned).toBe(true);
    });

    test("does not construct an unregistered provider", async () => {
        await expect(registry.create("unknown")).rejects.toThrow(/not registered/);
    });
});
