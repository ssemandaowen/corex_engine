"use strict";

const connectorSettingsService = require("@core/services/connectorSettingsService");

describe("provider connector schema bootstrap", () => {
    test("loads data connector schemas from trusted provider package contributions", () => {
        expect(connectorSettingsService.getSchema("twelvedata")).toMatchObject({
            axis: "data", config: {}, secrets: ["apiKey"]
        });
        expect(connectorSettingsService.getSchema("yahoo")).toMatchObject({
            axis: "data", config: { symbolMapJson: { type: "string", required: false, default: "{}" } }, secrets: []
        });
        expect(connectorSettingsService.getSchema("paper")).toMatchObject({ axis: "execution" });
        expect(connectorSettingsService.getSchema("metaapi")).toMatchObject({ axis: "execution" });
    });

    test("automatically forwards future trusted plugin schemas after engine bootstrap", () => {
        const { registerAccountConnectorSchema } = require("@data");
        const { registerProviderSideEffectRisk } = require("../../packages/corex-market-data/src/ProviderConnectorSchemas");
        registerProviderSideEffectRisk("futurefeed", "read-only");
        registerAccountConnectorSchema("futurefeed", {
            axis: "data",
            config: { region: { type: "string", required: true } },
            secrets: ["accessToken"],
            version: "1"
        });
        expect(connectorSettingsService.getSchema("futurefeed")).toMatchObject({
            axis: "data", config: { region: { type: "string", required: true } }, secrets: ["accessToken"]
        });
    });

    test("does not expose file paths or unverified OANDA token scope as account connectors", () => {
        expect(connectorSettingsService.getSchema("file")).toBeNull();
        expect(connectorSettingsService.getSchema("oanda")).toBeNull();
    });
});
