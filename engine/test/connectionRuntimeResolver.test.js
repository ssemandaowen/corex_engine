"use strict";

const ConnectionRuntimeResolver = require("../services/connectionRuntimeResolver");

describe("ConnectionRuntimeResolver", () => {
    const manifest = {
        getManifest: jest.fn(() => ({
            id: "twelvedata",
            version: "1.0.0",
            axis: "data",
            credentialKeys: ["apiKey"],
        })),
    };
    const schema = {
        config: {},
        secrets: ["apiKey"],
    };

    test("resolves an exact account-owned settings version and keeps credentials outside the snapshot", async () => {
        const settingsService = {
            CONNECTOR_SCHEMAS: { twelvedata: schema },
            getConnectionVersion: jest.fn(async () => ({
                connectionId: "conn-a",
                accountId: "account-a",
                connectorType: "twelvedata",
                status: "active",
                settingsVersion: 7,
                credentialsComplete: true,
                credentialsEncrypted: true,
                config: {},
                secrets: { apiKey: "decrypted-only-in-memory" },
            })),
        };
        const resolver = new ConnectionRuntimeResolver({ settingsService, providerManifest: manifest });

        const result = await resolver.resolve({
            accountId: "account-a",
            connectionId: "conn-a",
            purpose: "data",
            expectedSettingsVersion: 7,
        });

        expect(settingsService.getConnectionVersion).toHaveBeenCalledWith("conn-a", "account-a", 7);
        expect(result.snapshot).toMatchObject({
            connectionId: "conn-a",
            accountId: "account-a",
            connectorType: "twelvedata",
            purpose: "data",
            settingsVersion: 7,
            providerManifestVersion: "1.0.0",
            config: {},
        });
        expect(Object.isFrozen(result.snapshot)).toBe(true);
        expect(Object.isFrozen(result.credentials)).toBe(true);
        expect(result.credentials.apiKey).toBe("decrypted-only-in-memory");
        expect(JSON.stringify(result.snapshot)).not.toContain("decrypted-only-in-memory");
    });

    test("rejects an execution connector when it is selected for market data", async () => {
        const settingsService = {
            CONNECTOR_SCHEMAS: { twelvedata: schema },
            getConnectionById: jest.fn(async () => ({
                connectionId: "conn-a",
                accountId: "account-a",
                connectorType: "twelvedata",
                status: "active",
                settingsVersion: 1,
                credentialsComplete: true,
                credentialsEncrypted: true,
                config: {},
                secrets: { apiKey: "secret" },
            })),
        };
        const executionManifest = {
            getManifest: () => ({ id: "metaapi", version: "1.0.0", axis: "execution", credentialKeys: ["token"] }),
        };
        const resolver = new ConnectionRuntimeResolver({ settingsService, providerManifest: executionManifest });

        await expect(resolver.resolve({
            accountId: "account-a",
            connectionId: "conn-a",
            purpose: "data",
        })).rejects.toThrow("CONNECTION_PROVIDER_PURPOSE_MISMATCH");
    });

    test("rejects a missing historical settings version instead of falling forward", async () => {
        const settingsService = {
            CONNECTOR_SCHEMAS: { twelvedata: schema },
            getConnectionVersion: jest.fn(async () => null),
            getConnectionById: jest.fn(),
        };
        const resolver = new ConnectionRuntimeResolver({ settingsService, providerManifest: manifest });

        await expect(resolver.resolve({
            accountId: "account-a",
            connectionId: "conn-a",
            purpose: "data",
            expectedSettingsVersion: 6,
        })).rejects.toThrow("CONNECTION_SETTINGS_VERSION_UNAVAILABLE");
        expect(settingsService.getConnectionById).not.toHaveBeenCalled();
    });
});
