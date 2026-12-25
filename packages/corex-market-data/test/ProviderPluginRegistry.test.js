"use strict";

const { ProviderPluginRegistry, providerPluginRegistry } = require("../src/ProviderPluginRegistry");

describe("ProviderPluginRegistry", () => {
    test("registers server-owned descriptors and creates providers with isolated broker instances", async () => {
        const descriptor = providerPluginRegistry.getDescriptor("twelvedata");
        expect(descriptor).toMatchObject({
            id: "twelvedata",
            version: "1.0.0",
            capabilities: { realtime: { supported: true } },
        });

        const first = providerPluginRegistry.create("twelvedata", { apiKey: "key-a", sourceId: "runtime-a" });
        const second = providerPluginRegistry.create("twelvedata", { apiKey: "key-b", sourceId: "runtime-b" });
        expect(first).not.toBe(second);
        expect(first._broker).not.toBe(second._broker);
        expect(first._sourceId).toBe("runtime-a");
        expect(second._sourceId).toBe("runtime-b");

        await first.cleanup();
        await second.cleanup();
    });

    test("rejects unknown server-installed providers", () => {
        expect(() => providerPluginRegistry.create("unknown", {})).toThrow("DATA_PROVIDER_PLUGIN_UNAVAILABLE");
    });

    test("rejects duplicate registration", () => {
        const registry = new ProviderPluginRegistry();
        const factory = () => ({ connect() {}, fetchHistory() {} });
        registry.register("sample", { version: "1" }, factory);
        expect(() => registry.register("sample", { version: "1" }, factory)).toThrow("PROVIDER_PLUGIN_ALREADY_REGISTERED");
    });
});
