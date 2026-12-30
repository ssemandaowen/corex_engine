"use strict";

const {
    DATA_PROVIDER_PLUGIN_CONTRACT_VERSION,
    validateProviderPluginDescriptor,
    validateProviderPluginCatalog,
    validateEvidenceStatePromotion,
    EVIDENCE_STATES,
    validateProviderPlugin
} = require("../src/ProviderPluginContract");
const {
    loadProviderEvidenceCatalog,
    parseProviderEvidenceRecord
} = require("../src/ProviderEvidenceCatalog");

const evidenceCatalog = loadProviderEvidenceCatalog();

function makeDescriptor(id, capabilities) {
    return {
        contractVersion: DATA_PROVIDER_PLUGIN_CONTRACT_VERSION,
        id,
        version: "1.0.0",
        capabilities: {
            historical: { supported: false },
            realtime: { supported: false, transport: null },
            replay: { supported: false },
            priceComponents: [],
            ...capabilities
        }
    };
}

function makeProvider(capabilities, extra = {}) {
    return {
        async connect() {},
        async fetchHistory() { return []; },
        async subscribe() { return { async unsubscribe() {} }; },
        async unsubscribe() {},
        async startReplay() { return { cancel() {} }; },
        getCapabilities() { return capabilities; },
        getStatus() { return { connected: true, authorized: true, lastHeartbeat: Date.now() }; },
        async cleanup() {},
        ...extra
    };
}

describe("ProviderPluginContract v1", () => {
    test("dimensions schema requires evidence state and every research dimension", () => {
        const fs = require("fs");
        const path = require("path");
        const schema = JSON.parse(fs.readFileSync(
            path.join(__dirname, "..", "PROVIDER_DIMENSIONS.schema.json"),
            "utf8"
        ));
        const dimensions = schema.$defs.capability.properties.dimensions;
        expect(dimensions.required).toEqual(expect.arrayContaining([
            "subscriptionModel", "timeframes", "priceBasis", "volumeMeaning",
            "delay", "candleTimestampConvention", "timezone",
            "formingCandleIncluded", "revisableAfterClose", "ordering",
            "maxPerRequest", "historyDepth", "rateLimits", "heartbeat",
            "reconnectResume", "cancellation", "syncOnConnect"
        ]));
        expect(schema.$defs.evidenceState.enum).toEqual([
            "unknown", "documented", "observed", "conformance-tested"
        ]);
    });

    test.each([
        ["Twelve Data", "twelvedata", "websocket", false],
        ["OANDA v20 data", "oanda-data", "http-stream", false],
        ["Yahoo Finance", "yahoo", null, false],
        ["File data", "file", null, true]
    ])("%s transport/capability profile is representable", (label, id, transport, replay) => {
        const realtime = !!transport;
        const historical = {
            supported: true,
            intervals: ["1m", "5m", "1h", "1d"],
            maxBars: 5000,
            pagination: "time-range"
        };
        const descriptor = makeDescriptor(id, {
            historical,
            realtime: { supported: realtime, transport },
            replay: { supported: replay },
            priceComponents: ["mid", "bid", "ask"]
        });
        const runtimeCapabilities = {
            historical: { supported: true },
            realtime: { supported: realtime },
            replay: { supported: replay }
        };
        const provider = makeProvider(runtimeCapabilities);
        expect(validateProviderPluginDescriptor(descriptor)).toEqual({ valid: true, errors: [] });
        expect(validateProviderPlugin(provider, descriptor)).toEqual({ valid: true, errors: [] });
    });

    test("evidence state promotion never exceeds the provider record", () => {
        expect(EVIDENCE_STATES).toEqual([
            "unknown", "documented", "observed", "conformance-tested"
        ]);
        expect(validateEvidenceStatePromotion("documented", "documented").valid).toBe(true);
        expect(validateEvidenceStatePromotion("observed", "documented")).toEqual({
            valid: false,
            error: "declared evidence state exceeds provider evidence record"
        });
        expect(validateEvidenceStatePromotion("conformance-tested", "observed").valid).toBe(false);
        expect(validateEvidenceStatePromotion("unknown", "unknown").valid).toBe(true);
        expect(validateEvidenceStatePromotion("invented", "observed").valid).toBe(false);
    });

    test("loads every trusted provider Verdict record and binds descriptor capabilities", () => {
        expect(evidenceCatalog.valid).toBe(true);
        expect(Object.keys(evidenceCatalog.providers)).toEqual([
            "file", "metaapi", "oanda", "twelvedata", "yahoo"
        ]);

        const descriptor = makeDescriptor("twelvedata", {
            historical: {
                supported: true,
                intervals: ["1m", "5m", "1h", "1d"],
                maxBars: 5000,
                pagination: "time-range",
                evidenceCapability: "candles / rest-range / bar-open-time",
                evidence: { state: "documented", recordRef: "evidence/twelvedata.md" }
            },
            realtime: {
                supported: true,
                transport: "websocket",
                evidenceCapability: "quotes / websocket / event-time",
                evidence: { state: "documented", recordRef: "evidence/twelvedata.md" }
            },
            replay: { supported: false }
        });
        const result = validateProviderPluginCatalog([descriptor], evidenceCatalog);
        expect(result.valid).toBe(true);
        expect(result.errors).toEqual([]);
    });

    test("trusted catalog rejects evidence over-promotion and missing bindings", () => {
        const descriptor = makeDescriptor("twelvedata", {
            historical: {
                supported: true,
                intervals: ["1m"],
                maxBars: 5000,
                pagination: "time-range",
                evidenceCapability: "candles / rest-range / bar-open-time",
                evidence: { state: "conformance-tested", recordRef: "evidence/twelvedata.md" }
            },
            realtime: { supported: false, transport: null },
            replay: { supported: false }
        });
        const result = validateProviderPluginCatalog([descriptor], evidenceCatalog);
        expect(result.valid).toBe(false);
        expect(result.errors).toContain("twelvedata.historical: capability evidence state exceeds provider Verdict ceiling");

        delete descriptor.capabilities.historical.evidence;
        const missing = validateProviderPluginCatalog([descriptor], evidenceCatalog);
        expect(missing.errors).toContain("twelvedata.historical: supported capability requires an evidence object");
    });

    test("evidence parser rejects malformed and mismatched records", () => {
        const result = parseProviderEvidenceRecord("twelvedata", "# Provider Evidence Record — `oanda`");
        expect(result.valid).toBe(false);
        expect(result.errors).toContain("evidence record heading does not match providerId");
    });

    test("evidence discovery supports providers added without a hard-coded registry", () => {
        const fs = require("fs");
        const os = require("os");
        const path = require("path");
        const source = fs.readFileSync(path.join(__dirname, "..", "evidence", "twelvedata.md"), "utf8");
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), "corex-provider-evidence-"));
        try {
            fs.writeFileSync(
                path.join(directory, "futurefeed.md"),
                source.replaceAll("`twelvedata`", "`futurefeed`"),
                "utf8"
            );
            const discovered = loadProviderEvidenceCatalog({ evidenceDir: directory });
            expect(discovered.valid).toBe(true);
            expect(Object.keys(discovered.providers)).toEqual(["futurefeed"]);
        } finally {
            fs.rmSync(directory, { recursive: true, force: true });
        }
    });

    test("capability cannot exceed current declared state even if the ceiling is higher", () => {
        const fs = require("fs");
        const path = require("path");
        const { validateCapabilityEvidenceBinding } = require("../src/ProviderEvidenceCatalog");
        const markdown = fs.readFileSync(path.join(__dirname, "..", "evidence", "twelvedata.md"), "utf8")
            .replace("| candles / rest-range / bar-open-time | observed | observed |", "| candles / rest-range / bar-open-time | unknown | documented |");
        const record = parseProviderEvidenceRecord("twelvedata", markdown);
        const result = validateCapabilityEvidenceBinding("twelvedata", {
            supported: true,
            evidenceCapability: "candles / rest-range / bar-open-time",
            evidence: { state: "documented", recordRef: "evidence/twelvedata.md" }
        }, { providers: { twelvedata: record } });
        expect(result.valid).toBe(false);
        expect(result.errors).toContain("capability evidence state exceeds provider Verdict declared state");
    });

    test("catalog rejects duplicate provider IDs", () => {
        const descriptor = makeDescriptor("duplicate", {
            historical: { supported: false },
            realtime: { supported: false, transport: null },
            replay: { supported: false }
        });
        const result = validateProviderPluginCatalog([descriptor, descriptor], evidenceCatalog);
        expect(result.valid).toBe(false);
        expect(result.errors).toContain("duplicate provider id: duplicate");
    });

    test("descriptor rejects secret-bearing fields", () => {
        const descriptor = makeDescriptor("unsafe", {
            historical: { supported: false },
            realtime: { supported: false, transport: null },
            replay: { supported: false },
            credentials: { apiKey: "never-store-here" }
        });
        const result = validateProviderPluginDescriptor(descriptor);
        expect(result.valid).toBe(false);
        expect(result.errors.some((error) => error.includes("secret-bearing field"))).toBe(true);
    });

    test("historical-only provider does not need streaming methods", () => {
        const descriptor = makeDescriptor("history-only", {
            historical: { supported: true, intervals: ["1d"], maxBars: 1000, pagination: "none" },
            realtime: { supported: false, transport: null },
            replay: { supported: false }
        });
        const provider = makeProvider({
            historical: { supported: true },
            realtime: { supported: false },
            replay: { supported: false }
        }, { subscribe: undefined, unsubscribe: undefined, startReplay: undefined });
        expect(validateProviderPlugin(provider, descriptor).valid).toBe(true);
    });

    test("rejects realtime claims without subscription lifecycle methods", () => {
        const descriptor = makeDescriptor("bad-stream", {
            historical: { supported: false },
            realtime: { supported: true, transport: "http-stream" },
            replay: { supported: false }
        });
        const provider = makeProvider({
            historical: { supported: false },
            realtime: { supported: true },
            replay: { supported: false }
        }, { subscribe: undefined });
        const result = validateProviderPlugin(provider, descriptor);
        expect(result.valid).toBe(false);
        expect(result.errors).toContain("realtime capability requires subscribe()");
    });

    test("rejects unsupported transports and unknown contract versions", () => {
        const descriptor = makeDescriptor("bad-transport", {
            historical: { supported: false },
            realtime: { supported: true, transport: "socket.io" },
            replay: { supported: false }
        });
        descriptor.contractVersion = "99.0.0";
        const result = validateProviderPluginDescriptor(descriptor);
        expect(result.valid).toBe(false);
        expect(result.errors).toContain("unsupported contractVersion");
        expect(result.errors).toContain("realtime transport must be websocket, http-stream or polling");
    });

    test("rejects runtime capability drift from the declared descriptor", () => {
        const descriptor = makeDescriptor("lying-provider", {
            historical: { supported: true, intervals: ["1m"], maxBars: 100, pagination: "none" },
            realtime: { supported: false, transport: null },
            replay: { supported: false }
        });
        const provider = makeProvider({
            historical: { supported: false },
            realtime: { supported: false },
            replay: { supported: false }
        });
        const result = validateProviderPlugin(provider, descriptor);
        expect(result.valid).toBe(false);
        expect(result.errors).toContain("runtime capabilities contradict historical descriptor");
    });

    test("requires a replay method only when replay is declared", () => {
        const descriptor = makeDescriptor("file-replay", {
            historical: { supported: true, intervals: ["1m"], maxBars: Infinity, pagination: "none" },
            realtime: { supported: false, transport: null },
            replay: { supported: true }
        });
        const provider = makeProvider({
            historical: { supported: true },
            realtime: { supported: false },
            replay: { supported: true }
        }, { startReplay: undefined });
        const result = validateProviderPlugin(provider, descriptor);
        expect(result.valid).toBe(false);
        expect(result.errors).toContain("replay capability requires startReplay()");
    });
});
