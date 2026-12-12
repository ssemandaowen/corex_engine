"use strict";

const { resolveProviderSettings } = require("../../src/contracts/ProviderSettings");

test("provider descriptor pins connection and settings version without credentials", () => {
  const settings = resolveProviderSettings({
    providerId: "TwelveData",
    connectionId: "connection-7",
    settingsVersion: "settings-v4",
    options: { interval: "1h", outputsize: 500 }
  });
  expect(settings.providerId).toBe("twelvedata");
  expect(settings.connectionId).toBe("connection-7");
  expect(settings.settingsVersion).toBe("settings-v4");
  expect(settings.settingsHash).toMatch(/^[a-f0-9]{64}$/);
  expect(Object.isFrozen(settings.options)).toBe(true);
});

test("settings hash is independent of option key order", () => {
  const a = resolveProviderSettings({ providerId: "x", connectionId: "c", settingsVersion: "1", options: { a: 1, b: 2 } });
  const b = resolveProviderSettings({ providerId: "x", connectionId: "c", settingsVersion: "1", options: { b: 2, a: 1 } });
  expect(a.settingsHash).toBe(b.settingsHash);
});

test("connection settings hash contributes to canonical provider settings identity", () => {
  const a = resolveProviderSettings({
    providerId: "yahoo", connectionId: "connection-7", settingsVersion: "3",
    connectionSettingsHash: "a".repeat(64), options: { interval: "1d" }
  });
  const b = resolveProviderSettings({
    providerId: "yahoo", connectionId: "connection-7", settingsVersion: "3",
    connectionSettingsHash: "b".repeat(64), options: { interval: "1d" }
  });
  expect(a.connectionSettingsHash).toBe("a".repeat(64));
  expect(a.settingsHash).not.toBe(b.settingsHash);
});

test("provider descriptor rejects malformed connection settings hashes", () => {
  expect(() => resolveProviderSettings({
    providerId: "yahoo", connectionId: "connection-7", settingsVersion: "3",
    connectionSettingsHash: "not-a-hash", options: {}
  })).toThrow(/connectionSettingsHash must be a SHA-256 hash/);
});

test("provider descriptor rejects nested authorization headers and session secrets", () => {
  expect(() => resolveProviderSettings({
    providerId: "twelvedata",
    connectionId: "connection-7",
    settingsVersion: "v1",
    options: { headers: { Authorization: "Bearer hidden" } }
  })).toThrow(/secret vault/);
  expect(() => resolveProviderSettings({
    providerId: "twelvedata",
    connectionId: "connection-7",
    settingsVersion: "v1",
    options: { apiKey: "must-not-appear" }
  })).toThrow(/secret vault/);
});
