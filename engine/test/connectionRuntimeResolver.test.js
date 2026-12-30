"use strict";

const ConnectionRuntimeResolver = require("../services/connectionRuntimeResolver");

const schemas = {
    twelvedata: {
        config: {
            wsEnabled: { type: "boolean", default: true },
            rateLimit: { type: "number", default: 8 }
        },
        secrets: ["apiKey"]
    },
    metaapi: {
        config: {
            accountId: { type: "string", required: true },
            region: { type: "string", default: "mt4-us-01" }
        },
        secrets: ["token"]
    }
};

const manifests = {
    getManifest: jest.fn((id) => ({
        twelvedata: { id: "twelvedata", axis: "data", version: "2026.11.22", credentialKeys: ["apiKey"] },
        metaapi: { id: "metaapi", axis: "execution", version: "2026.11.22", credentialKeys: ["token"] }
    })[id] || null)
};

function connection(overrides = {}) {
    return {
        connectionId: "conn-a",
        accountId: "account-a",
        connectorType: "twelvedata",
        status: "active",
        settingsVersion: 4,
        config: { rateLimit: 12 },
        secrets: { apiKey: "secret-api-key" },
        ...overrides
    };
}

function buildResolver(row = connection(), historicalVersions = {}) {
    const settingsService = {
        getConnectionById: jest.fn(async (id, accountId) => {
            if (id !== row.connectionId || accountId !== row.accountId) return null;
            return row;
        }),
        getConnectionVersion: jest.fn(async (id, accountId, version) => {
            if (id !== row.connectionId || accountId !== row.accountId) return null;
            return historicalVersions[version] || (Number(version) === Number(row.settingsVersion) ? row : null);
        })
    };
    return {
        resolver: new ConnectionRuntimeResolver({
            settingsService,
            providerManifest: manifests,
            connectorSchemas: schemas,
            installationRepository: { isInstalledForAccount: jest.fn(async () => true) }
        }),
        settingsService
    };
}

describe("ConnectionRuntimeResolver", () => {
    beforeEach(() => manifests.getManifest.mockClear());

    test("requires an explicit connection id and never falls back to a provider lookup", async () => {
        const { resolver, settingsService } = buildResolver();
        await expect(resolver.resolve({ accountId: "account-a", purpose: "data" }))
            .rejects.toMatchObject({ code: "CONNECTION_ID_REQUIRED" });
        expect(settingsService.getConnectionById).not.toHaveBeenCalled();
    });

    test("resolves the exact account-owned connection and returns a secret-free immutable snapshot", async () => {
        const { resolver, settingsService } = buildResolver();
        const result = await resolver.resolve({
            accountId: "account-a",
            connectionId: "conn-a",
            purpose: "data"
        });

        expect(settingsService.getConnectionById).toHaveBeenCalledWith("conn-a", "account-a");
        expect(result.snapshot).toMatchObject({
            connectionId: "conn-a",
            accountId: "account-a",
            connectorType: "twelvedata",
            purpose: "data",
            settingsVersion: 4,
            config: { rateLimit: 12, wsEnabled: true }
        });
        expect(result.snapshot.configHash).toMatch(/^[a-f0-9]{64}$/);
        expect(JSON.stringify(result.snapshot)).not.toContain("secret-api-key");
        expect(result.credentials).toEqual({ apiKey: "secret-api-key" });
        expect(Object.isFrozen(result)).toBe(true);
        expect(Object.isFrozen(result.snapshot)).toBe(true);
        expect(Object.isFrozen(result.snapshot.config)).toBe(true);
        expect(Object.isFrozen(result.credentials)).toBe(true);
    });

    test("rejects a connection that is not owned by the requested account", async () => {
        const { resolver } = buildResolver();
        await expect(resolver.resolve({
            accountId: "account-b",
            connectionId: "conn-a",
            purpose: "data"
        })).rejects.toMatchObject({ code: "CONNECTION_NOT_FOUND" });
    });

    test("recovers the exact historical connection revision after current settings change", async () => {
        const historical = connection({
            settingsVersion: 4,
            config: { rateLimit: 6 },
            secrets: { apiKey: "historical-secret" }
        });
        const { resolver, settingsService } = buildResolver(
            connection({ settingsVersion: 5, config: { rateLimit: 20 }, secrets: { apiKey: "current-secret" } }),
            { 4: historical }
        );

        const result = await resolver.resolve({
            accountId: "account-a",
            connectionId: "conn-a",
            purpose: "data",
            expectedSettingsVersion: 4
        });

        expect(settingsService.getConnectionVersion).toHaveBeenCalledWith("conn-a", "account-a", 4);
        expect(result.snapshot.settingsVersion).toBe(4);
        expect(result.snapshot.config.rateLimit).toBe(6);
        expect(result.credentials.apiKey).toBe("historical-secret");
    });

    test("fails closed when a pinned connection revision is unavailable", async () => {
        const { resolver } = buildResolver(connection({ settingsVersion: 5 }));
        await expect(resolver.resolve({
            accountId: "account-a",
            connectionId: "conn-a",
            purpose: "data",
            expectedSettingsVersion: 4
        })).rejects.toMatchObject({ code: "CONNECTION_SETTINGS_VERSION_UNAVAILABLE" });
    });

    test("rejects historical revisions that were not safely encrypted", async () => {
        const incomplete = connection({ credentialsComplete: false });
        const { resolver } = buildResolver(connection({ settingsVersion: 5 }), { 4: incomplete });
        await expect(resolver.resolve({
            accountId: "account-a",
            connectionId: "conn-a",
            purpose: "data",
            expectedSettingsVersion: 4
        })).rejects.toMatchObject({ code: "CONNECTION_VERSION_CREDENTIALS_UNAVAILABLE" });
    });

    test("rejects current plaintext credentials before provider initialization", async () => {
        const { resolver } = buildResolver(connection({ credentialsEncrypted: false }));
        await expect(resolver.resolve({
            accountId: "account-a",
            connectionId: "conn-a",
            purpose: "data"
        })).rejects.toMatchObject({ code: "CONNECTION_CREDENTIALS_NOT_ENCRYPTED" });
    });

    test("rejects revoked connections", async () => {
        const { resolver } = buildResolver(connection({ status: "revoked" }));
        await expect(resolver.resolve({
            accountId: "account-a",
            connectionId: "conn-a",
            purpose: "data"
        })).rejects.toMatchObject({ code: "CONNECTION_NOT_ACTIVE" });
    });

    test("rejects a connector that is no longer installed by the account owner", async () => {
        const { resolver } = buildResolver();
        resolver.installationRepository.isInstalledForAccount.mockResolvedValue(false);
        await expect(resolver.resolve({
            accountId: "account-a",
            connectionId: "conn-a",
            purpose: "data"
        })).rejects.toMatchObject({ code: "CONNECTION_PLUGIN_NOT_INSTALLED" });
    });

    test("rejects selecting an execution connector for market data", async () => {
        const row = connection({
            connectorType: "metaapi",
            config: { accountId: "broker-account" },
            secrets: { token: "meta-token" }
        });
        const { resolver } = buildResolver(row);
        await expect(resolver.resolve({
            accountId: "account-a",
            connectionId: "conn-a",
            purpose: "data"
        })).rejects.toMatchObject({ code: "CONNECTION_PROVIDER_PURPOSE_MISMATCH" });
    });

    test("rejects missing provider credentials before runtime initialization", async () => {
        const { resolver } = buildResolver(connection({ secrets: {} }));
        await expect(resolver.resolve({
            accountId: "account-a",
            connectionId: "conn-a",
            purpose: "data"
        })).rejects.toMatchObject({ code: "CONNECTION_CREDENTIAL_REQUIRED" });
    });

    test("rejects invalid persisted configuration instead of silently defaulting unknown fields", async () => {
        const { resolver } = buildResolver(connection({
            config: { rateLimit: 12, unregisteredSetting: true }
        }));
        await expect(resolver.resolve({
            accountId: "account-a",
            connectionId: "conn-a",
            purpose: "data"
        })).rejects.toMatchObject({ code: "CONNECTION_CONFIG_UNKNOWN_FIELDS" });
    });
});
