"use strict";

const {
  DEFAULT_BATCH_SIZE,
  canonicalizeBarRows,
  createBarSourceFromRows,
  applyBarRange,
  barSourceWithRange
} = require("../../src/data/normalization");

function row(time, overrides = {}) {
  return {
    time,
    open: 100,
    high: 101,
    low: 99,
    close: 100,
    volume: 1,
    ...overrides
  };
}

async function drain(source) {
  const chunks = [];
  for await (const chunk of source.chunks()) chunks.push(chunk);
  return chunks;
}

describe("package canonical row normalization", () => {
  test("sorts rows, drops duplicates and preserves unknown volume", () => {
    const bars = canonicalizeBarRows([
      row(3000),
      row(1000, { volume: null }),
      row(2000),
      row(2000, { close: 9999 }),
      row(4000, { high: 90 })
    ]);
    expect(bars.map((bar) => bar.time)).toEqual([1000, 2000, 3000]);
    expect(bars[0].volume).toBeNull();
  });

  test("rejects non-arrays and unusable responses", () => {
    expect(() => canonicalizeBarRows(null)).toThrow(expect.objectContaining({
      code: "DATA_INVALID",
      retryable: false
    }));
    expect(() => canonicalizeBarRows([row(1, { high: 90 })])).toThrow(expect.objectContaining({
      code: "DATA_INVALID"
    }));
  });
});

describe("package canonical BarSource", () => {
  test("emits typed-array chunks with a NaN sentinel for unknown volume", async () => {
    const source = createBarSourceFromRows([
      row(1000, { volume: null }),
      row(2000)
    ], { batchSize: 1 });
    const chunks = await drain(source);
    expect(chunks).toHaveLength(2);
    expect(chunks[0].length).toBe(1);
    expect(chunks[0].time).toBeInstanceOf(Float64Array);
    expect(Number.isNaN(chunks[0].volume[0])).toBe(true);
    expect(chunks[1].volume[0]).toBe(1);
    expect(Object.isFrozen(chunks[0])).toBe(true);
  });

  test("honours the abort signal between chunks", async () => {
    const controller = new AbortController();
    const source = createBarSourceFromRows([row(1000), row(2000)], {
      batchSize: 1,
      signal: controller.signal
    });
    const iterator = source.chunks();
    await iterator.next();
    controller.abort();
    await expect(iterator.next()).rejects.toMatchObject({ code: "CANCELLED" });
  });

  test("uses the documented default batch size", () => {
    expect(DEFAULT_BATCH_SIZE).toBe(2048);
  });
});

describe("package range selection", () => {
  test("slices arrays by points and dates", () => {
    const bars = [row(1000), row(2000), row(3000), row(4000)];
    expect(applyBarRange(bars, { mode: "points", points: 2 }).map((bar) => bar.time))
      .toEqual([3000, 4000]);
    expect(applyBarRange(bars, {
      mode: "dates",
      start: new Date(1000).toISOString(),
      end: new Date(3000).toISOString()
    }).map((bar) => bar.time)).toEqual([1000, 2000, 3000]);
  });

  test("fails closed for unsupported modes and empty selections", () => {
    expect(() => applyBarRange([row(1000)], { mode: "bars" }))
      .toThrow(expect.objectContaining({ code: "RANGE_MODE_INVALID" }));
    expect(() => applyBarRange([row(1000)], {
      mode: "dates",
      start: new Date(5000).toISOString(),
      end: new Date(6000).toISOString()
    })).toThrow(expect.objectContaining({ code: "RANGE_EMPTY" }));
  });

  test("applies a date range while streaming", async () => {
    const source = createBarSourceFromRows([row(1000), row(2000), row(3000)], { batchSize: 1 });
    const chunks = await drain(barSourceWithRange(source, {
      mode: "dates",
      start: new Date(2000).toISOString(),
      end: new Date(3000).toISOString()
    }));
    expect(chunks.flatMap((chunk) => Array.from(chunk.time))).toEqual([2000, 3000]);
  });

  test("keeps the last N bars while streaming", async () => {
    const source = createBarSourceFromRows([row(1000), row(2000), row(3000), row(4000)], { batchSize: 3 });
    const chunks = await drain(barSourceWithRange(source, { mode: "points", points: 2 }));
    expect(chunks).toHaveLength(1);
    expect(Array.from(chunks[0].time)).toEqual([3000, 4000]);
  });
});