"use strict";

const {
    MARKET_CALENDAR_VERSION,
    JOB_TIMEFRAMES,
    resolveMarketCalendar,
    resolveAnnualization,
    resolveJobAnnualization,
    pinProviderSelection,
    selectProvider,
    selectOwnedProvider,
    resolvePaperAccount,
    resolveBacktestProviderSelection,
    resolvePinnedProvider,
    buildProviderData,
    pinDatasetSelection,
    buildDatasetData,
    describeRequestedRange,
    applyBarRange,
    barSourceWithRange
} = require("../engine/adapters/backtest/backtestSelection");

const HASH = "a".repeat(64);

function expectCode(fn, code) {
    let caught = null;
    try {
        fn();
    } catch (error) {
        caught = error;
    }
    expect(caught).toBeTruthy();
    expect(caught.code).toBe(code);
}

function snapshot(overrides = {}) {
    return {
        accountId: "acct-1",
        connectionId: "conn-1",
        connectorType: "twelvedata",
        purpose: "data",
        settingsVersion: 3,
        providerManifestVersion: "1",
        config: { region: "us" },
        configHash: HASH,
        ...overrides
    };
}

function pin(overrides = {}) {
    return {
        accountId: "acct-1",
        connectionId: "conn-1",
        settingsVersion: 3,
        providerId: "twelvedata",
        manifestVersion: "1",
        settingsHash: HASH,
        options: { region: "us" },
        ...overrides
    };
}

function fakeChunk(rows) {
    const keys = ["time", "open", "high", "low", "close", "volume"];
    const chunk = {};
    for (const key of keys) {
        chunk[key] = new Float64Array(rows.map((row) => row[key]));
    }
    chunk.length = rows.length;
    return Object.freeze(chunk);
}

function rows(...times) {
    return times.map((time) => ({
        time,
        open: 100,
        high: 101,
        low: 99,
        close: 100,
        volume: 1
    }));
}

function fakeBarSource(chunks) {
    return {
        async *chunks() {
            for (const chunk of chunks) yield chunk;
        }
    };
}

describe("D1 market calendar resolution", () => {
    test("infers the calendar from the instrument asset class", () => {
        expect(resolveMarketCalendar({ symbol: "BTC/USD" })).toMatchObject({
            id: "crypto-24x7",
            version: MARKET_CALENDAR_VERSION,
            source: "symbol",
            assetClass: "crypto"
        });
        expect(resolveMarketCalendar({ symbol: "EUR/USD" }).id).toBe("fx-24x5");
        expect(resolveMarketCalendar({ symbol: "AAPL" }).id).toBe("equity-us-regular");
    });

    test("accepts an explicit calendar as an override", () => {
        const resolved = resolveMarketCalendar({ symbol: "XAUUSD", requestedCalendar: "FX-24X5" });
        expect(resolved).toMatchObject({ id: "fx-24x5", source: "request" });
        expect(Object.isFrozen(resolved)).toBe(true);
    });

    test("fails closed for unclassifiable symbols and unknown calendars", () => {
        for (const symbol of ["XAUUSD", "SPX500", "", undefined]) {
            expectCode(() => resolveMarketCalendar({ symbol }), "MARKET_CALENDAR_REQUIRED");
        }
        expectCode(
            () => resolveMarketCalendar({ symbol: "AAPL", requestedCalendar: "equity-us-extended" }),
            "MARKET_CALENDAR_REQUIRED"
        );
    });

    test("resolves annualization for the approved job timeframes only", () => {
        expect(resolveAnnualization({ symbol: "AAPL", timeframe: "1h" })).toMatchObject({
            calendarId: "equity-us-regular",
            calendarVersion: 1,
            timeframe: "1h",
            barsPerYear: 1638
        });
        expect(resolveAnnualization({ symbol: "BTC/USD", timeframe: "4h" }).barsPerYear).toBe(2190);
        expect(resolveAnnualization({ symbol: "EUR/USD", timeframe: "1d" }).barsPerYear).toBe(252);
        expect(JOB_TIMEFRAMES).not.toContain("1w");
        expectCode(
            () => resolveAnnualization({ symbol: "EUR/USD", timeframe: "1w" }),
            "CONTRACT_TIMEFRAME_INVALID"
        );
        expectCode(
            () => resolveAnnualization({ symbol: "EUR/USD", timeframe: "2h" }),
            "CONTRACT_TIMEFRAME_INVALID"
        );
    });

    test("job annualization cannot inherit an FX or equity calendar for gold, indices or unknown symbols", () => {
        for (const symbol of ["XAUUSD", "SPX500", "US500", "UNKNOWN_XYZ", ""]) {
            for (const timeframe of JOB_TIMEFRAMES) {
                expectCode(
                    () => resolveJobAnnualization({ symbol, timeframe }),
                    "MARKET_CALENDAR_REQUIRED"
                );
            }
        }
        // An explicit supported calendar is still accepted.
        expect(resolveJobAnnualization({
            symbol: "XAUUSD",
            timeframe: "1d",
            requestedCalendar: "fx-24x5"
        })).toMatchObject({ calendarId: "fx-24x5", barsPerYear: 252 });
        // But an unsupported explicit calendar fails closed.
        expectCode(
            () => resolveJobAnnualization({
                symbol: "XAUUSD",
                timeframe: "1d",
                requestedCalendar: "gold-24x5"
            }),
            "MARKET_CALENDAR_REQUIRED"
        );
    });
});

describe("D2 provider pinning", () => {
    test("pins the server-resolved snapshot without credentials", async () => {
        const resolver = {
            resolve: jest.fn(async () => ({
                snapshot: snapshot(),
                credentials: { apiKey: "secret" }
            }))
        };

        const selected = await selectProvider({ resolver, accountId: "acct-1", connectionId: "conn-1" });

        expect(resolver.resolve).toHaveBeenCalledWith({
            accountId: "acct-1",
            connectionId: "conn-1",
            purpose: "data"
        });
        expect(selected).toEqual({
            accountId: "acct-1",
            connectionId: "conn-1",
            settingsVersion: 3,
            providerId: "twelvedata",
            manifestVersion: "1",
            settingsHash: HASH,
            options: { region: "us" }
        });
        expect(JSON.stringify(selected)).not.toContain("secret");
        expect(Object.isFrozen(selected)).toBe(true);
        expect(Object.isFrozen(selected.options)).toBe(true);
    });

    test("verifies account ownership before pinning the selected connection", async () => {
        const db = {
            query: jest.fn(async () => ({
                rows: [{ account_id: "acct-1", type: "paper", status: "active" }]
            }))
        };
        const resolver = {
            resolve: jest.fn(async () => ({ snapshot: snapshot(), credentials: { apiKey: "secret" } }))
        };
        const selected = await selectOwnedProvider({
            db, resolver, userId: "user-1", accountId: "acct-1", connectionId: "conn-1"
        });
        expect(db.query).toHaveBeenCalledWith(expect.stringContaining("user_id = $2"), ["acct-1", "user-1"]);
        expect(resolver.resolve).toHaveBeenCalledWith({ accountId: "acct-1", connectionId: "conn-1", purpose: "data" });
        expect(selected).toMatchObject({ accountId: "acct-1", connectionId: "conn-1", providerId: "twelvedata" });
        expect(JSON.stringify(selected)).not.toContain("secret");
    });

    test("resolves the caller's default active paper account when accountId is omitted", async () => {
        const db = {
            query: jest.fn(async () => ({
                rows: [{ account_id: "default-paper", type: "paper", status: "active" }]
            }))
        };
        const resolver = {
            resolve: jest.fn(async () => ({ snapshot: snapshot({ accountId: "default-paper" }) }))
        };

        const account = await resolvePaperAccount({ db, userId: "user-1" });
        expect(account).toEqual({ accountId: "default-paper", type: "paper", status: "active" });
        const query = String(db.query.mock.calls[0][0]);
        expect(query).toContain("type = 'paper'");
        expect(query).toContain("status = 'active'");
        expect(query).toContain("is_default = true");

        const pin = await resolveBacktestProviderSelection({
            db, resolver, userId: "user-1", connectionId: "conn-1"
        });
        expect(pin).toMatchObject({ accountId: "default-paper", connectionId: "conn-1" });

        db.query.mockResolvedValueOnce({ rows: [] });
        await expect(resolvePaperAccount({ db, userId: "user-1" }))
            .rejects.toMatchObject({ code: "TRADING_ACCOUNT_REQUIRED", retryable: false });
    });

    test("rejects online selection without an account-owned connection", async () => {
        const db = { query: jest.fn() };
        const resolver = { resolve: jest.fn() };
        await expect(resolveBacktestProviderSelection({
            db, resolver, userId: "user-1", connectionId: ""
        })).rejects.toMatchObject({ code: "DATA_CONNECTION_REQUIRED", retryable: false });
        expect(db.query).not.toHaveBeenCalled();
        expect(resolver.resolve).not.toHaveBeenCalled();
    });

    test("requires a paper account and an authenticated owner", async () => {
        const resolver = { resolve: jest.fn() };
        const liveDb = {
            query: jest.fn(async () => ({
                rows: [{ account_id: "acct-1", type: "live", status: "active" }]
            }))
        };
        await expect(resolveBacktestProviderSelection({
            db: liveDb, resolver, userId: "user-1", connectionId: "conn-1"
        })).rejects.toMatchObject({ code: "PAPER_ACCOUNT_REQUIRED" });

        await expect(resolveBacktestProviderSelection({
            db: { query: jest.fn() }, resolver, userId: "", connectionId: "conn-1"
        })).rejects.toMatchObject({ code: "AUTHENTICATED_USER_REQUIRED" });
    });

    test("rejects an account that is missing, inactive or not owned by the caller", async () => {
        const db = { query: jest.fn(async () => ({ rows: [] })) };
        const resolver = { resolve: jest.fn() };
        await expect(selectOwnedProvider({
            db, resolver, userId: "user-1", accountId: "acct-1", connectionId: "conn-1"
        })).rejects.toMatchObject({ code: "TRADING_ACCOUNT_NOT_FOUND_OR_NOT_OWNED" });
        expect(resolver.resolve).not.toHaveBeenCalled();
    });

    test("rejects snapshots that are not a data-purpose connection", () => {
        expectCode(
            () => pinProviderSelection({ snapshot: snapshot({ purpose: "execution" }) }),
            "CONNECTION_PIN_INVALID"
        );
        expectCode(
            () => pinProviderSelection({ snapshot: snapshot({ settingsVersion: 0 }) }),
            "CONNECTION_PIN_INVALID"
        );
        expectCode(
            () => pinProviderSelection({ snapshot: snapshot({ configHash: "nope" }) }),
            "CONNECTION_PIN_INVALID"
        );
    });

    test("re-resolves the exact pinned revision and forwards credentials privately", async () => {
        const resolver = {
            resolve: jest.fn(async () => ({
                snapshot: snapshot(),
                credentials: { apiKey: "secret" }
            }))
        };

        const resolved = await resolvePinnedProvider({ resolver, pin: pin() });

        expect(resolver.resolve).toHaveBeenCalledWith({
            accountId: "acct-1",
            connectionId: "conn-1",
            purpose: "data",
            expectedSettingsVersion: 3
        });
        expect(resolved.credentials).toEqual({ apiKey: "secret" });
        expect(resolved.snapshot.settingsVersion).toBe(3);
    });

    test("never degrades to latest settings when the pin is missing or does not match", async () => {
        const resolver = { resolve: jest.fn() };

        await expect(resolvePinnedProvider({ resolver, pin: pin({ settingsVersion: null }) }))
            .rejects.toMatchObject({ code: "CONNECTION_PIN_REQUIRED" });
        await expect(resolvePinnedProvider({ resolver, pin: undefined }))
            .rejects.toMatchObject({ code: "CONNECTION_PIN_REQUIRED" });
        expect(resolver.resolve).not.toHaveBeenCalled();

        resolver.resolve = jest.fn(async () => ({ snapshot: snapshot({ settingsVersion: 4 }) }));
        await expect(resolvePinnedProvider({ resolver, pin: pin() }))
            .rejects.toMatchObject({ code: "CONNECTION_PIN_MISMATCH" });

        resolver.resolve = jest.fn(async () => ({ snapshot: snapshot({ configHash: "b".repeat(64) }) }));
        await expect(resolvePinnedProvider({ resolver, pin: pin() }))
            .rejects.toMatchObject({ code: "CONNECTION_PIN_MISMATCH" });

        resolver.resolve = jest.fn(async () => ({ snapshot: snapshot({ connectorType: "oanda" }) }));
        await expect(resolvePinnedProvider({ resolver, pin: pin() }))
            .rejects.toMatchObject({ code: "CONNECTION_PIN_MISMATCH" });

        resolver.resolve = jest.fn(async () => ({ snapshot: snapshot({ connectionId: "conn-2" }) }));
        await expect(resolvePinnedProvider({ resolver, pin: pin() }))
            .rejects.toMatchObject({ code: "CONNECTION_PIN_MISMATCH" });
    });

    test("fails terminally when the pinned connection was revoked, deleted or its revision is gone", async () => {
        for (const code of [
            "CONNECTION_NOT_FOUND",
            "CONNECTION_NOT_ACTIVE",
            "CONNECTION_SETTINGS_VERSION_UNAVAILABLE",
            "CONNECTION_SETTINGS_VERSION_MISMATCH",
            "CONNECTION_PIN_REQUIRED"
        ]) {
            const resolver = {
                resolve: jest.fn(async () => {
                    const error = new Error(code);
                    error.code = code;
                    error.retryable = false;
                    throw error;
                })
            };
            await expect(resolvePinnedProvider({ resolver, pin: pin() }))
                .rejects.toMatchObject({ code, retryable: false });
            expect(resolver.resolve).toHaveBeenCalledTimes(1);
        }
    });

    test("refuses a pin captured without a provider manifest version", async () => {
        const resolver = { resolve: jest.fn() };
        await expect(resolvePinnedProvider({ resolver, pin: pin({ manifestVersion: "" }) }))
            .rejects.toMatchObject({ code: "CONNECTION_PIN_REQUIRED", retryable: false });
        expect(resolver.resolve).not.toHaveBeenCalled();

        resolver.resolve = jest.fn(async () => ({
            snapshot: snapshot({ providerManifestVersion: "2" })
        }));
        await expect(resolvePinnedProvider({ resolver, pin: pin({ manifestVersion: "1" }) }))
            .rejects.toMatchObject({ code: "CONNECTION_PIN_MISMATCH" });
    });

    test("keeps credentials and filesystem paths out of the queued pin", async () => {
        const resolver = {
            resolve: jest.fn(async () => ({
                snapshot: snapshot({
                    config: { region: "us", apiKey: undefined, baseUrl: "https://api.example.invalid" },
                    credentials: { apiKey: "secret", token: "secret-token" }
                }),
                credentials: { apiKey: "secret", token: "secret-token" },
                files: { symbolPath: "/data/uploads/secret.csv" }
            }))
        };

        const selected = await selectProvider({ resolver, accountId: "acct-1", connectionId: "conn-1" });
        const serialized = JSON.stringify(selected);
        expect(serialized).not.toContain("secret");
        expect(serialized).not.toContain(".csv");
        expect(Object.keys(selected).sort()).toEqual([
            "accountId",
            "connectionId",
            "manifestVersion",
            "options",
            "providerId",
            "settingsHash",
            "settingsVersion"
        ]);
    });

    test("builds the package provider descriptor with a string version", () => {
        const data = buildProviderData(pin());
        expect(data).toEqual({
            kind: "provider",
            provider: {
                providerId: "twelvedata",
                connectionId: "conn-1",
                settingsVersion: "3",
                options: { region: "us" },
                settingsHash: HASH
            }
        });
        expect(Object.isFrozen(data)).toBe(true);
        expect(Object.isFrozen(data.provider)).toBe(true);

        expectCode(() => buildProviderData(pin({ settingsVersion: NaN })), "CONNECTION_PIN_INVALID");
        expectCode(() => buildProviderData(pin({ settingsHash: "x" })), "CONNECTION_PIN_INVALID");
        expectCode(() => buildProviderData(null), "CONNECTION_PIN_INVALID");
    });
});

describe("dataset pinning", () => {
    test("reduces an upload record to an identity-only reference", () => {
        const pinned = pinDatasetSelection({
            id: "upload-1",
            digest: HASH.toUpperCase(),
            barsCount: "1200",
            symbol: "EURUSD",
            source: "manual",
            symbolPath: "/data/uploads/secret.csv",
            dedupPath: "/data/dedup/blob.csv"
        });

        expect(pinned).toEqual({
            datasetRef: { id: "upload-1", contentHash: HASH },
            meta: { barsCount: 1200, symbol: "EURUSD", source: "manual" }
        });
        expect(JSON.stringify(pinned)).not.toContain(".csv");
        expect(Object.isFrozen(pinned.datasetRef)).toBe(true);
    });

    test("rejects records without a usable identity or digest", () => {
        expectCode(() => pinDatasetSelection(null), "DATASET_REFERENCE_INVALID");
        expectCode(() => pinDatasetSelection({ digest: HASH }), "DATASET_REFERENCE_INVALID");
        expectCode(() => pinDatasetSelection({ id: "upload-1" }), "DATASET_REFERENCE_INVALID");
        expectCode(() => pinDatasetSelection({ id: "upload-1", digest: "abc" }), "DATASET_REFERENCE_INVALID");
    });

    test("builds dataset spec data and rejects points ranges", () => {
        expect(buildDatasetData({
            datasetRef: { id: "upload-1", contentHash: HASH },
            range: { mode: "dates", start: "2024-01-01T00:00:00.000Z", end: "2024-02-01T00:00:00.000Z" }
        })).toEqual({
            kind: "dataset",
            datasetRef: { id: "upload-1", contentHash: HASH },
            range: { start: "2024-01-01T00:00:00.000Z", end: "2024-02-01T00:00:00.000Z" }
        });
        expectCode(
            () => buildDatasetData({
                datasetRef: { id: "upload-1", contentHash: HASH },
                range: { mode: "points", points: 100 }
            }),
            "RANGE_MODE_INVALID"
        );
        expectCode(() => buildDatasetData({ datasetRef: { id: "" } }), "DATASET_REFERENCE_INVALID");
    });
});

describe("range translation", () => {
    test("normalizes points and date requests", () => {
        expect(describeRequestedRange({ rangeMode: "points", rangePoints: 500 }))
            .toEqual({ mode: "points", points: 500 });
        expect(describeRequestedRange({ rangeMode: "dates", rangeStart: "2024-01-01", rangeEnd: "2024-02-01" }))
            .toEqual({ mode: "dates", start: "2024-01-01T00:00:00.000Z", end: "2024-02-01T00:00:00.000Z" });
        expectCode(
            () => describeRequestedRange({ rangeMode: "points", rangePoints: 5000, availableBars: 1200 }),
            "RANGE_EXCEEDS_DATASET"
        );
        expectCode(() => describeRequestedRange({ rangeMode: "points", rangePoints: 0 }), "RANGE_REQUIRED");
        expectCode(
            () => describeRequestedRange({ rangeMode: "dates", rangeStart: "2024-02-01", rangeEnd: "2024-01-01" }),
            "RANGE_REQUIRED"
        );
        expectCode(() => describeRequestedRange({ rangeMode: "bars" }), "RANGE_MODE_INVALID");
    });

    test("slices provider bar arrays", () => {
        const bars = rows(1000, 2000, 3000, 4000, 5000);
        expect(applyBarRange(bars, { mode: "points", points: 2 }).map((bar) => bar.time))
            .toEqual([4000, 5000]);
        expect(applyBarRange(bars, {
            mode: "dates",
            start: "1970-01-01T00:00:02.000Z",
            end: "1970-01-01T00:00:04.000Z"
        }).map((bar) => bar.time)).toEqual([2000, 3000, 4000]);
        expectCode(() => applyBarRange(bars, {
            mode: "dates",
            start: "1980-01-01T00:00:00.000Z",
            end: "1980-02-01T00:00:00.000Z"
        }), "RANGE_EMPTY");
    });

    test("filters a streaming BarSource by date and keeps the last N bars", async () => {
        const source = fakeBarSource([
            fakeChunk(rows(1000, 2000)),
            fakeChunk(rows(3000)),
            fakeChunk(rows(4000, 5000))
        ]);

        const tail = [];
        for await (const chunk of barSourceWithRange(source, { mode: "points", points: 3 }).chunks()) {
            tail.push(...chunk.time);
        }
        expect(tail).toEqual([3000, 4000, 5000]);

        const all = [];
        for await (const chunk of barSourceWithRange(source, { mode: "points", points: 20 }).chunks()) {
            all.push(...chunk.time);
        }
        expect(all).toEqual([1000, 2000, 3000, 4000, 5000]);

        const filtered = [];
        for await (const chunk of barSourceWithRange(source, {
            mode: "dates",
            start: new Date(2000).toISOString(),
            end: new Date(4000).toISOString()
        }).chunks()) {
            filtered.push(...chunk.time);
            expect(Object.isFrozen(chunk)).toBe(true);
        }
        expect(filtered).toEqual([2000, 3000, 4000]);
    });

    test("fails closed for empty selections and invalid sources", async () => {
        const source = fakeBarSource([fakeChunk(rows(1000))]);
        const empty = barSourceWithRange(source, {
            mode: "dates",
            start: new Date(5000).toISOString(),
            end: new Date(6000).toISOString()
        });
        await expect((async () => {
            for await (const _chunk of empty.chunks()) { /* consume */ }
        })()).rejects.toMatchObject({ code: "RANGE_EMPTY" });

        expect(() => barSourceWithRange({}, { mode: "points", points: 1 })).toThrow(TypeError);
    });
});