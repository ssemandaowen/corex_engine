"use strict";

const { Readable } = require("node:stream");
const {
    MARKET_CALENDARS,
    commissionRateFromPercent,
    parseTimeframe,
    minutesPerBar,
    barsPerYearForTimeframe,
    normalizeHeaderLine,
    createHeaderNormalizingStream,
    createDatasetPort,
    scopedReportId,
    publicReportId
} = require("../engine/adapters/backtest/contractNormalization");

async function collect(stream) {
    const chunks = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    return Buffer.concat(chunks).toString("utf8");
}

function expectContractError(fn, code) {
    let caught = null;
    try {
        fn();
    } catch (error) {
        caught = error;
    }
    expect(caught).toBeTruthy();
    expect(caught.code).toBe(code);
}

describe("commission normalization", () => {
    test("converts legacy percentages to package fractions", () => {
        expect(commissionRateFromPercent(0)).toBe(0);
        expect(commissionRateFromPercent(0.1)).toBeCloseTo(0.001, 12);
        expect(commissionRateFromPercent(2.5)).toBeCloseTo(0.025, 12);
        expect(commissionRateFromPercent("0.25")).toBeCloseTo(0.0025, 12);
        expect(commissionRateFromPercent(100)).toBe(1);
    });

    test("rejects missing or out-of-range percentages", () => {
        for (const value of [undefined, null, "", "   ", "abc", -0.1, 100.1, NaN, Infinity]) {
            expectContractError(() => commissionRateFromPercent(value), "CONTRACT_COMMISSION_INVALID");
        }
    });
});

describe("timeframe and calendar normalization", () => {
    test("parses only lowercase m/h/d/w timeframes", () => {
        expect(parseTimeframe("1m")).toEqual({ value: 1, unit: "m" });
        expect(parseTimeframe("15m")).toEqual({ value: 15, unit: "m" });
        expect(parseTimeframe("4h")).toEqual({ value: 4, unit: "h" });
        expect(parseTimeframe("1d")).toEqual({ value: 1, unit: "d" });
        expect(parseTimeframe("1w")).toEqual({ value: 1, unit: "w" });
        for (const value of ["", "0m", "1.5h", "1M", "1y", "m", "1"]) {
            expectContractError(() => parseTimeframe(value), "CONTRACT_TIMEFRAME_INVALID");
        }
        expect(minutesPerBar("1h")).toBe(60);
        expect(minutesPerBar("1d")).toBe(1440);
        expect(minutesPerBar("1w")).toBe(10080);
    });

    // D1 locked oracle: plans/tasks/BT-2.md "D1 — Market calendar catalogue".
    test.each([
        ["crypto-24x7", "1m", 525600],
        ["crypto-24x7", "5m", 105120],
        ["crypto-24x7", "15m", 35040],
        ["crypto-24x7", "1h", 8760],
        ["crypto-24x7", "4h", 2190],
        ["crypto-24x7", "1d", 365],
        ["fx-24x5", "1m", 362880],
        ["fx-24x5", "5m", 72576],
        ["fx-24x5", "15m", 24192],
        ["fx-24x5", "1h", 6048],
        ["fx-24x5", "4h", 1512],
        ["fx-24x5", "1d", 252],
        ["equity-us-regular", "1m", 98280],
        ["equity-us-regular", "5m", 19656],
        ["equity-us-regular", "15m", 6552],
        ["equity-us-regular", "1h", 1638],
        ["equity-us-regular", "4h", 409],
        ["equity-us-regular", "1d", 252]
    ])("derives barsPerYear for %s at %s", (calendar, timeframe, expected) => {
        expect(barsPerYearForTimeframe(timeframe, calendar)).toBe(expected);
    });

    test("derives weekly barsPerYear with the calendar's week convention", () => {
        expect(barsPerYearForTimeframe("1w", "crypto-24x7")).toBe(52);
        expect(barsPerYearForTimeframe("1w", "fx-24x5")).toBe(50);
    });

    test("fails closed without a known calendar or when the bar exceeds the session", () => {
        for (const calendar of [undefined, null, "", "unknown"]) {
            expectContractError(
                () => barsPerYearForTimeframe("1m", calendar),
                "CONTRACT_CALENDAR_REQUIRED"
            );
        }
        expectContractError(
            () => barsPerYearForTimeframe("24h", "equity-us-regular"),
            "CONTRACT_TIMEFRAME_INVALID"
        );
    });

    test("calendars are explicit and frozen", () => {
        expect(Object.keys(MARKET_CALENDARS).sort()).toEqual([
            "crypto-24x7",
            "equity-us-regular",
            "fx-24x5"
        ]);
        expect(Object.isFrozen(MARKET_CALENDARS)).toBe(true);
        for (const calendar of Object.values(MARKET_CALENDARS)) {
            expect(calendar.tradingDaysPerYear).toBeGreaterThan(0);
            expect(calendar.minutesPerTradingDay).toBeGreaterThan(0);
            expect(calendar.tradingDaysPerWeek).toBeGreaterThan(0);
        }
    });
});

describe("CSV header normalization", () => {
    test("maps legacy aliases to the package BarSource columns in place", () => {
        expect(normalizeHeaderLine("Date,Open,High,Low,Close,Volume")).toBe(
            "time,open,high,low,close,volume"
        );
        expect(normalizeHeaderLine("timestamp,o,h,l,c,v")).toBe(
            "time,open,high,low,close,volume"
        );
        expect(normalizeHeaderLine("datetime,open,high,low,price,vol")).toBe(
            "time,open,high,low,close,volume"
        );
        expect(normalizeHeaderLine("Time,Open,High,Low,Close,Symbol")).toBe(
            "time,open,high,low,close,Symbol"
        );
        expect(normalizeHeaderLine("\"Date\",\"Close\",\"Open\",\"High\",\"Low\"")).toBe(
            "time,close,open,high,low"
        );
        expect(normalizeHeaderLine("Date,Open,High,Low,Close\r")).toBe(
            "time,open,high,low,close"
        );
        expect(normalizeHeaderLine("\uFEFFDate,Open,High,Low,Close,Volume")).toBe(
            "time,open,high,low,close,volume"
        );
    });

    test("rejects headers the package cannot consume", () => {
        for (const value of ["", "Date,Open,High,Low", "time,open,high,low,close,price"]) {
            expectContractError(() => normalizeHeaderLine(value), "CONTRACT_HEADER_INVALID");
        }
    });

    test("normalizes a header split across stream chunks and leaves rows intact", async () => {
        const rows = "2024-01-01T00:00:00Z,1,2,0.5,1.5,10\n2024-01-02T00:00:00Z,1.5,2.5,1,2,20\n";
        const stream = Readable.from(["Date,Op", "en,High,Low,Close,Volume\r\n" + rows])
            .pipe(createHeaderNormalizingStream());
        expect(await collect(stream)).toBe(
            "time,open,high,low,close,volume\n" + rows
        );
    });

    test("handles a header without a trailing newline", async () => {
        const stream = Readable.from(["Date,Open,High,Low,Close"]).pipe(
            createHeaderNormalizingStream()
        );
        expect(await collect(stream)).toBe("time,open,high,low,close\n");
    });

    test("rejects empty or invalid streams", async () => {
        await expect(collect(Readable.from([]).pipe(createHeaderNormalizingStream()))).rejects.toMatchObject({
            code: "CONTRACT_HEADER_INVALID"
        });
        await expect(
            collect(Readable.from(["Date,Open,High\n1,2,3"]).pipe(createHeaderNormalizingStream()))
        ).rejects.toMatchObject({ code: "CONTRACT_HEADER_INVALID" });
    });
});

describe("dataset port contract", () => {
    function fakeAdapter(result = { barSource: { chunks: async function* () {} } }) {
        const calls = [];
        return {
            calls,
            async open(args) {
                calls.push(args);
                return result;
            }
        };
    }

    const data = {
        kind: "dataset",
        datasetRef: { id: "ds-1", contentHash: "A".repeat(64) }
    };

    test("maps the package spec to the identity-only adapter call", async () => {
        const expectedBarSource = { chunks: async function* () {} };
        const adapter = fakeAdapter({ barSource: expectedBarSource });
        const port = createDatasetPort({ adapter, userId: " user-1 " });
        const barSource = await port.open(data, { signal: "job-signal" });

        expect(barSource).toBe(expectedBarSource);
        expect(adapter.calls).toEqual([
            {
                userId: "user-1",
                datasetId: "ds-1",
                digest: "a".repeat(64),
                signal: "job-signal"
            }
        ]);
        expect(typeof barSource.chunks).toBe("function");
    });

    test("accepts an adapter that returns a BarSource directly", async () => {
        const direct = { chunks: async function* () {} };
        const port = createDatasetPort({ adapter: fakeAdapter(direct), userId: "user-1" });
        await expect(port.open(data, {})).resolves.toBe(direct);
    });

    test("rejects composition without a user or adapter", () => {
        expect(() => createDatasetPort({ adapter: fakeAdapter(), userId: "" })).toThrow(
            expect.objectContaining({ code: "CONTRACT_USER_REQUIRED" })
        );
        expect(() => createDatasetPort({ userId: "user-1" })).toThrow(TypeError);
    });

    test("rejects non-dataset specs, incomplete refs and invalid adapters", async () => {
        const port = createDatasetPort({ adapter: fakeAdapter(), userId: "user-1" });
        await expect(port.open({ kind: "provider" }, {})).rejects.toMatchObject({
            code: "CONTRACT_DATASET_REQUIRED"
        });
        await expect(port.open({ kind: "dataset", datasetRef: { id: "ds-1" } }, {})).rejects.toMatchObject({
            code: "CONTRACT_DATASET_REQUIRED"
        });

        const invalid = createDatasetPort({ adapter: fakeAdapter({ barSource: {} }), userId: "user-1" });
        await expect(invalid.open(data, {})).rejects.toMatchObject({
            code: "CONTRACT_DATASET_INVALID"
        });
    });
});

describe("report id normalization", () => {
    test("round-trips the scoped report identity", () => {
        expect(scopedReportId("user-1", "abc123")).toBe("user-1::abc123");
        expect(publicReportId("user-1", "user-1::abc123")).toBe("abc123");
        expect(publicReportId("user-2", "user-1::abc123")).toBeNull();
        expect(publicReportId("user-1", "abc123")).toBe("abc123");
        expect(publicReportId("", "abc123")).toBeNull();
        expect(publicReportId("user-1", "")).toBeNull();
    });

    test("rejects an empty user or public id", () => {
        for (const [userId, publicId] of [["", "abc"], ["user-1", ""], [null, null]]) {
            expectContractError(() => scopedReportId(userId, publicId), "CONTRACT_REPORT_ID_INVALID");
        }
    });
});