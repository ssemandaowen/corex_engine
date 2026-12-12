"use strict";

const { FileDataProvider } = require("../src/providers/FileDataProvider");

describe("FileDataProvider", () => {
    const CSV_CONTENT = [
        "time,open,high,low,close,volume",
        "1700000000000,100,101,99,100.5,100",
        "1700000060000,100.5,102,100,101,150",
        "1700000120000,101,103,100.5,102,200"
    ].join("\n");

    const JSON_CONTENT = JSON.stringify([
        { time: 1700000000000, open: 100, high: 101, low: 99, close: 100.5, volume: 100 },
        { time: 1700000060000, open: 100.5, high: 102, low: 100, close: 101, volume: 150 },
        { time: 1700000120000, open: 101, high: 103, low: 100.5, close: 102, volume: 200 }
    ]);

    let tmpDir;

    beforeEach(() => {
        const os = require("os");
        const path = require("path");
        tmpDir = path.join(os.tmpdir(), `filedp-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
        require("fs").mkdirSync(tmpDir, { recursive: true });
    });

    afterEach(() => {
        const fs = require("fs");
        fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    const writeCsv = (name, content) => {
        const path = require("path");
        const fs = require("fs");
        const p = path.join(tmpDir, name);
        fs.writeFileSync(p, content);
        return p;
    };

    describe("config shape (decision #4)", () => {
        test("rejects negative or non-finite replay speed", () => {
            expect(() => new FileDataProvider({ path: "/tmp/test.csv", speed: -1 }))
                .toThrow("Replay speed must be a finite non-negative number.");
        });
        test("accepts structured config object", () => {
            const provider = new FileDataProvider({
                type: "file",
                path: "/tmp/test.csv",
                speed: 2.0,
                loop: true,
                startOffset: 1700000000000
            });

            expect(provider._config.path).toBe("/tmp/test.csv");
            expect(provider._config.speed).toBe(2.0);
            expect(provider._config.loop).toBe(true);
            expect(provider._config.startOffset).toBe(1700000000000);
        });

        test("applies defaults for missing fields", () => {
            const provider = new FileDataProvider({ path: "/tmp/test.csv" });

            expect(provider._config.speed).toBe(1.0);
            expect(provider._config.loop).toBe(false);
            expect(provider._config.startOffset).toBe(null);
        });
    });

    describe("connect / load", () => {
        test("loads CSV bars and normalizes timestamps", async () => {
            const p = writeCsv("data.csv", CSV_CONTENT);
            const provider = new FileDataProvider({ type: "file", path: p });
            await provider.connect();

            expect(provider._bars).toHaveLength(3);
            expect(provider._bars[0].open).toBe(100);
            expect(provider._bars[0].time).toBe(1700000000000);
        });

        test("loads JSON bars", async () => {
            const p = writeCsv("data.json", JSON_CONTENT);
            const provider = new FileDataProvider({ type: "file", path: p });
            await provider.connect();

            expect(provider._bars).toHaveLength(3);
        });

        test("rejects malformed JSONL with a typed data error", async () => {
            const provider = new FileDataProvider({ path: writeCsv("bad.jsonl", "{not-json}\n") });
            await expect(provider.connect()).rejects.toMatchObject({ code: "DATA_INVALID" });
        });

        test("rejects files with no valid OHLC bars", async () => {
            const csv = "time,open,high,low,close\n1700000000000,0,1,0,1\n";
            const provider = new FileDataProvider({ path: writeCsv("invalid.csv", csv) });
            await expect(provider.connect()).rejects.toMatchObject({ code: "DATA_INVALID" });
        });

        test("throws DataProviderError for missing file", async () => {
            const provider = new FileDataProvider({ type: "file", path: "/nonexistent/path.csv" });
            await expect(provider.connect()).rejects.toMatchObject({ code: "PROVIDER_UNAVAILABLE" });
        });
    });

    describe("fetchHistory", () => {
        test("returns bars capped at outputsize", async () => {
            const p = writeCsv("data.csv", CSV_CONTENT);
            const provider = new FileDataProvider({ type: "file", path: p });
            await provider.connect();

            const bars = await provider.fetchHistory({ symbol: "AAPL", interval: "1m", outputsize: 2 });
            expect(bars).toHaveLength(2);
        });

        test("filters multi-symbol files to the requested canonical symbol", async () => {
            const csv = [
                "time,open,high,low,close,volume,symbol",
                "1700000000000,1.1,1.2,1.0,1.15,10,EUR/USD",
                "1700000060000,150,152,149,151,20,AAPL"
            ].join("\n");
            const provider = new FileDataProvider({ path: writeCsv("multi.csv", csv) });
            await provider.connect();
            const bars = await provider.fetchHistory({ symbol: "EURUSD", interval: "1m" });
            expect(bars).toHaveLength(1);
            expect(bars[0].symbol).toBe("EURUSD");
        });

        test("rejects non-positive output limits", async () => {
            const provider = new FileDataProvider({ path: writeCsv("data.csv", CSV_CONTENT) });
            await provider.connect();
            await expect(provider.fetchHistory({ symbol: "AAPL", interval: "1m", outputsize: 0 }))
                .rejects.toMatchObject({ code: "DATA_INVALID" });
        });

        test("returns all bars when outputsize is omitted", async () => {
            const p = writeCsv("data.csv", CSV_CONTENT);
            const provider = new FileDataProvider({ type: "file", path: p });
            await provider.connect();

            const bars = await provider.fetchHistory({ symbol: "AAPL", interval: "1m" });
            expect(bars).toHaveLength(3);
        });
    });

    describe("data validation", () => {
        test("parses ISO timestamps and preserves missing volume as null", async () => {
            const csv = [
                "time,open,high,low,close,volume",
                "2026-11-28T10:00:00.000Z,1.1,1.2,1.0,1.15,",
                "2026-11-28T10:01:00.000Z,,,,1.2,10"
            ].join("\n");
            const provider = new FileDataProvider({ path: writeCsv("iso.csv", csv) });
            await provider.connect();
            expect(provider._bars).toHaveLength(1);
            expect(provider._bars[0].time).toBe(Date.parse("2026-11-28T10:00:00.000Z"));
            expect(provider._bars[0].volume).toBeNull();
        });
    });

    describe("startOffset", () => {
        test("filters bars before startOffset", async () => {
            const p = writeCsv("data.csv", CSV_CONTENT);
            const provider = new FileDataProvider({
                type: "file",
                path: p,
                startOffset: 1700000060000
            });
            await provider.connect();

            expect(provider._bars).toHaveLength(2);
            expect(provider._bars[0].time).toBe(1700000060000);
        });
    });

    describe("symbol normalization (decision #3)", () => {
        test("normalizes symbol in _mapRowToBar", async () => {
            const csvWithSymbol = [
                "time,open,high,low,close,volume,symbol",
                "1700000000000,100,101,99,100.5,100,EUR/USD"
            ].join("\n");
            const p = writeCsv("sym.csv", csvWithSymbol);
            const provider = new FileDataProvider({ type: "file", path: p });
            await provider.connect();

            expect(provider._bars[0].symbol).toBe("EURUSD");
        });

        test("uses override symbol when provided and normalizes it", async () => {
            const provider = new FileDataProvider({
                type: "file",
                path: writeCsv("data.csv", CSV_CONTENT),
                symbol: "GBP/JPY"
            });
            await provider.connect();

            expect(provider._bars[0].symbol).toBe("GBPJPY");
        });
    });

    describe("getCapabilities / getStatus", () => {
        test("returns replay-only capabilities with streaming=false", async () => {
            const p = writeCsv("data.csv", CSV_CONTENT);
            const provider = new FileDataProvider({ type: "file", path: p });
            await provider.connect();

            const caps = provider.getCapabilities();
            expect(caps.streaming).toBe(false);
            expect(caps.maxBars).toBe(3);
        });

        test("returns connected=true after connect", async () => {
            const p = writeCsv("data.csv", CSV_CONTENT);
            const provider = new FileDataProvider({ type: "file", path: p });
            await provider.connect();

            const status = provider.getStatus();
            expect(status.connected).toBe(true);
            expect(status.authorized).toBe(true);
        });
    });

    describe("replay cancellation", () => {
        test("returns a cancellable handle and stops timed replay on AbortSignal", async () => {
            jest.useFakeTimers();
            const provider = new FileDataProvider({ path: writeCsv("replay.csv", CSV_CONTENT), speed: 0.1 });
            await provider.connect();
            const emitSpy = jest.spyOn(provider, "_emitBarAsTick");
            const controller = new AbortController();
            try {
                const handle = await provider.startReplay({ symbol: "AAPL", signal: controller.signal });
                expect(typeof handle.stop).toBe("function");
                expect(emitSpy).toHaveBeenCalledTimes(1);
                controller.abort();
                jest.advanceTimersByTime(5000);
                expect(emitSpy).toHaveBeenCalledTimes(1);
                expect(provider._replaying).toBe(false);
            } finally {
                await provider.cleanup();
                emitSpy.mockRestore();
                jest.useRealTimers();
            }
        });

        test("tags replay ticks with the provider source identity", async () => {
            const { bus, EVENTS } = require("@events/bus");
            const provider = new FileDataProvider({
                path: writeCsv("tagged-replay.csv", CSV_CONTENT), speed: 0, sourceId: "runtime-file-1"
            });
            await provider.connect();
            const emitSpy = jest.spyOn(bus, "emit");
            try {
                await provider.startReplay({ symbol: "AAPL" });
                const tickCall = emitSpy.mock.calls.find(([event]) => event === EVENTS.MARKET.TICK);
                expect(tickCall[1]).toMatchObject({ providerSourceId: "runtime-file-1", symbol: "AAPL" });
            } finally {
                emitSpy.mockRestore();
                await provider.cleanup();
            }
        });

        test("rejects a replay request whose AbortSignal is already aborted", async () => {
            const provider = new FileDataProvider({ path: writeCsv("replay.csv", CSV_CONTENT) });
            await provider.connect();
            const controller = new AbortController();
            controller.abort();
            await expect(provider.startReplay({ signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
            await provider.cleanup();
        });
    });

    describe("cleanup", () => {
        test("clears bars and connection state", async () => {
            const p = writeCsv("data.csv", CSV_CONTENT);
            const provider = new FileDataProvider({ type: "file", path: p });
            await provider.connect();
            await provider.cleanup();

            expect(provider._bars).toHaveLength(0);
            expect(provider._connected).toBe(false);
        });
    });

    describe("sample data files in data/sample/", () => {
        const SAMPLE_DIR = require("path").resolve(__dirname, "../../../data/sample");

        test("loads EURUSD_1m.csv (20 rows, OHLCV)", async () => {
            const provider = new FileDataProvider({
                type: "file",
                path: require("path").join(SAMPLE_DIR, "EURUSD_1m.csv")
            });
            await provider.connect();

            expect(provider._bars).toHaveLength(20);
            expect(provider._bars[0].symbol).toBe("EURUSD");
            expect(provider._bars[0].open).toBe(1.0735);
        });

        test("loads EURUSD_1h.json (9 rows, JSON array)", async () => {
            const provider = new FileDataProvider({
                type: "file",
                path: require("path").join(SAMPLE_DIR, "EURUSD_1h.json")
            });
            await provider.connect();

            expect(provider._bars).toHaveLength(9);
            expect(provider._bars[0].symbol).toBe("EURUSD");
        });

        test("loads EURUSD_1d.jsonl (10 rows, JSONL)", async () => {
            const provider = new FileDataProvider({
                type: "file",
                path: require("path").join(SAMPLE_DIR, "EURUSD_1d.jsonl")
            });
            await provider.connect();

            expect(provider._bars).toHaveLength(10);
            expect(provider._bars[0].symbol).toBe("EURUSD");
        });
    });
});
