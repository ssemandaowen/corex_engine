"use strict";

const { Readable } = require("node:stream");
const { gzipSync } = require("node:zlib");
const { BarSource } = require("../../src/data/BarSource");

async function collect(source) {
  const chunks = [];
  for await (const chunk of source.chunks()) chunks.push(chunk);
  return chunks;
}

const csv = "time,open,high,low,close,volume\n1000,10,12,9,11,100\n2000,11,13,10,12,120\n3000,12,14,11,13,130\n";

test("streams CSV into typed-array chunks", async () => {
  const chunks = await collect(new BarSource(Readable.from([csv]), { batchSize: 2 }));
  expect(chunks.map((chunk) => chunk.length)).toEqual([2, 1]);
  expect(chunks[0].close).toBeInstanceOf(Float64Array);
  expect(Array.from(chunks[0].close)).toEqual([11, 12]);
});

test("streams gzip CSV", async () => {
  const chunks = await collect(new BarSource(Readable.from([gzipSync(csv)]), { gzip: true, batchSize: 10 }));
  expect(chunks).toHaveLength(1);
  expect(chunks[0].length).toBe(3);
});

test("preserves absent volume as an unknown value rather than inventing zero", async () => {
  const noVolume = "time,open,high,low,close\n1000,10,12,9,11\n";
  const chunks = await collect(new BarSource(Readable.from([noVolume])));
  expect(Number.isNaN(chunks[0].volume[0])).toBe(true);
});

test("rejects non-monotonic timestamps with row number", async () => {
  const invalid = "time,open,high,low,close\n2,10,12,9,11\n1,11,13,10,12\n";
  await expect(collect(new BarSource(Readable.from([invalid])))).rejects.toThrow(/row 3/);
});

test("rejects invalid OHLC", async () => {
  const invalid = "time,open,high,low,close\n1,10,9,8,11\n";
  await expect(collect(new BarSource(Readable.from([invalid])))).rejects.toThrow(/high must be/);
});

test("honours cancellation before reading begins", async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(collect(new BarSource(Readable.from([csv]), { signal: controller.signal }))).rejects.toMatchObject({ code: "CANCELLED" });
});

test("enforces compressed byte ceiling", async () => {
  await expect(collect(new BarSource(Readable.from([csv]), { maxBytes: 10 }))).rejects.toThrow(/byte limit exceeded/);
});

test("enforces compressed gzip byte ceiling", async () => {
  await expect(collect(new BarSource(Readable.from([gzipSync(csv)]), { gzip: true, maxBytes: 10 }))).rejects.toThrow(/byte limit exceeded/);
});

test("enforces expanded gzip byte ceiling", async () => {
  const expanded = "time,open,high,low,close\n" + "1,10,12,9,11\n".repeat(100);
  await expect(collect(new BarSource(Readable.from([gzipSync(expanded)]), { gzip: true, maxBytes: 100 }))).rejects.toThrow(/byte limit exceeded/);
});

test("streams one million rows without materialising the full dataset", async () => {
  async function* rows() {
    yield "time,open,high,low,close\n";
    for (let start = 1; start <= 1000000; start += 1000) {
      let batch = "";
      const end = Math.min(1000000, start + 999);
      for (let i = start; i <= end; i += 1) batch += `${i},10,12,9,11\n`;
      yield batch;
    }
  }
  let bars = 0;
  let chunks = 0;
  let maxChunkLength = 0;
  for await (const chunk of new BarSource(Readable.from(rows()), { batchSize: 512, maxBytes: 30000000 }).chunks()) {
    bars += chunk.length;
    chunks += 1;
    maxChunkLength = Math.max(maxChunkLength, chunk.length);
  }
  expect(bars).toBe(1000000);
  expect(chunks).toBe(1954);
  expect(maxChunkLength).toBe(512);
});
