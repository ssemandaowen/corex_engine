"use strict";

const { accountConnectorSchemas, registerAccountConnectorSchemas } = require("..");

describe("provider-contributed account connector schemas", () => {
    test("registers account-owned data providers from their plugin modules", () => {
        const register = jest.fn((id, schema) => ({ id, schema }));
        const result = registerAccountConnectorSchemas(register);
        expect(result.map((entry) => entry.id)).toEqual(["twelvedata", "yahoo"]);
        expect(register).toHaveBeenCalledTimes(2);
        expect(accountConnectorSchemas[0].schema).toMatchObject({
            axis: "data", config: {}, secrets: ["apiKey"], version: "1"
        });
        expect(accountConnectorSchemas[1].schema).toMatchObject({
            axis: "data", config: { symbolMapJson: { type: "string", required: false, default: "{}" } }, secrets: [], version: "1"
        });
    });

    test("keeps File dataset-owned and OANDA withheld while still registering OANDA capability metadata", () => {
        const ids = accountConnectorSchemas.map((entry) => entry.connectorType);
        expect(ids).not.toContain("file");
        expect(ids).not.toContain("oanda");
        const { ProviderManifest, providerPluginRegistry } = require("..");
        expect(providerPluginRegistry.has("oanda")).toBe(true);
        expect(ProviderManifest.getManifest("oanda")).toMatchObject({
            id: "oanda", axis: "data", credentialKeys: ["token"],
            capabilities: { streaming: true }, verified: false
        });
        const { registerAccountConnectorSchema } = require("../src/ProviderConnectorSchemas");
        expect(() => registerAccountConnectorSchema("oanda", {
            axis: "data", config: {}, secrets: ["token"], version: "1"
        })).toThrow(/explicitly classified as none or read-only/);
    });

    test("forwards future trusted plugin schema contributions to the account registry", () => {
        const register = jest.fn();
        registerAccountConnectorSchemas(register);
        const { registerProviderSideEffectRisk, registerAccountConnectorSchema } = require("../src/ProviderConnectorSchemas");
        registerProviderSideEffectRisk("futurefeed", "read-only");
        registerAccountConnectorSchema("futurefeed", {
            axis: "data", config: { region: { type: "string", required: true } }, secrets: [], version: "1"
        });
        expect(register).toHaveBeenCalledWith("futurefeed", expect.objectContaining({ axis: "data" }));
    });

    test("rejects provider config fields outside the account schema contract", () => {
        const { registerAccountConnectorSchema } = require("../src/ProviderConnectorSchemas");
        expect(() => registerAccountConnectorSchema("badconfig", {
            axis: "data", config: { path: { type: "object" } }, secrets: [], version: "1"
        })).toThrow(/string\/number\/boolean schemas/);
    });

    test("does not expose the internal side-effect risk override as a public package API", () => {
        expect(require("..").registerProviderSideEffectRisk).toBeUndefined();
    });

    test("rejects missing registration callback", () => {
        expect(() => registerAccountConnectorSchemas(null)).toThrow("register must be a function");
    });
});
