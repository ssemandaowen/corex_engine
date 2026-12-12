"use strict";

const {
  MARKET_CALENDAR_VERSION,
  MARKET_CALENDARS,
  JOB_TIMEFRAMES,
  parseTimeframe,
  minutesPerBar,
  barsPerYearForTimeframe,
  resolveMarketCalendar,
  resolveAnnualization
} = require("../../src/calendar");

function expectCode(fn, code) {
  let caught = null;
  try {
    fn();
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeTruthy();
  expect(caught.code).toBe(code);
  expect(caught.retryable).toBe(false);
}

describe("package market calendar catalogue", () => {
  test("exposes the three approved v1 calendars and no default", () => {
    expect(MARKET_CALENDAR_VERSION).toBe(1);
    expect(Object.keys(MARKET_CALENDARS).sort()).toEqual([
      "crypto-24x7",
      "equity-us-regular",
      "fx-24x5"
    ]);
    expect(JOB_TIMEFRAMES).toEqual(["1m", "5m", "15m", "1h", "4h", "1d"]);
  });

  test("keeps weekly parseable but rejects it for v1 jobs", () => {
    expect(parseTimeframe("1w")).toEqual({ value: 1, unit: "w" });
    expect(minutesPerBar("1w")).toBe(7 * 24 * 60);
    expect(barsPerYearForTimeframe("1w", "fx-24x5")).toBe(50);
    expectCode(
      () => resolveAnnualization({ symbol: "EUR/USD", timeframe: "1w", assetClass: "fx" }),
      "CONTRACT_TIMEFRAME_INVALID"
    );
  });

  test("rejects malformed timeframes and calendars", () => {
    for (const value of ["", "1", "0m", "1M", "1h30", "2 months", null]) {
      expectCode(() => parseTimeframe(value), "CONTRACT_TIMEFRAME_INVALID");
    }
    expectCode(() => barsPerYearForTimeframe("1d", "gold-24x5"), "CONTRACT_CALENDAR_REQUIRED");
    expectCode(() => barsPerYearForTimeframe("1h", ""), "CONTRACT_CALENDAR_REQUIRED");
  });
});

describe("package annualization oracle", () => {
  const cases = [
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
  ];

  test.each(cases)("%s %s -> %s bars/year", (calendar, timeframe, expected) => {
    expect(barsPerYearForTimeframe(timeframe, calendar)).toBe(expected);
  });
});

describe("package D1 strict resolution", () => {
  test("infers only crypto, FX and equity asset classes", () => {
    expect(resolveMarketCalendar({ symbol: "BTC/USD", assetClass: "crypto" }))
      .toMatchObject({ id: "crypto-24x7", source: "symbol", assetClass: "crypto" });
    expect(resolveMarketCalendar({ symbol: "EUR/USD", assetClass: "fx" }))
      .toMatchObject({ id: "fx-24x5", source: "symbol" });
    expect(resolveMarketCalendar({ symbol: "AAPL", assetClass: "equity" }))
      .toMatchObject({ id: "equity-us-regular", source: "symbol" });
  });

  test("gold, indices and unknown instruments cannot inherit a calendar", () => {
    for (const assetClass of ["other", "commodity", "index", "", null, undefined]) {
      expectCode(
        () => resolveMarketCalendar({ symbol: "XAUUSD", assetClass }),
        "MARKET_CALENDAR_REQUIRED"
      );
    }
    // An unknown symbol whose resolver reports `other` also fails closed.
    expectCode(
      () => resolveMarketCalendar({
        symbol: "SPX500",
        resolveAssetClass: () => ({ assetClass: "other" })
      }),
      "MARKET_CALENDAR_REQUIRED"
    );
    // A resolver that throws must not be treated as FX.
    expectCode(
      () => resolveMarketCalendar({
        symbol: "???",
        resolveAssetClass: () => { throw new Error("unknown instrument"); }
      }),
      "MARKET_CALENDAR_REQUIRED"
    );
  });

  test("accepts only a supported explicit calendar for gold and indices", () => {
    expect(resolveMarketCalendar({ symbol: "XAUUSD", requestedCalendar: "FX-24X5" }))
      .toMatchObject({ id: "fx-24x5", source: "request", assetClass: null });
    expect(resolveAnnualization({
      symbol: "SPX500",
      timeframe: "1h",
      requestedCalendar: "equity-us-regular"
    })).toMatchObject({ calendarId: "equity-us-regular", barsPerYear: 1638 });
    expectCode(
      () => resolveMarketCalendar({ symbol: "XAUUSD", requestedCalendar: "gold-24x5" }),
      "MARKET_CALENDAR_REQUIRED"
    );
  });
});