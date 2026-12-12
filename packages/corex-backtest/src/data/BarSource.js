"use strict";

const { Transform } = require("node:stream");
const { createGunzip } = require("node:zlib");
const readline = require("node:readline");
const { BacktestError } = require("../contracts/BacktestError");

function dataError(message, row, cause) {
  return new BacktestError("DATA_INVALID", row ? `${message} (row ${row})` : message, {
    retryable: false,
    details: row ? { row } : undefined,
    cause
  });
}

function csvFields(line) {
  const fields = [];
  let value = "";
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"' && quoted && line[i + 1] === '"') {
      value += '"';
      i += 1;
    } else if (char === '"') {
      quoted = !quoted;
    } else if (char === "," && !quoted) {
      fields.push(value.trim());
      value = "";
    } else {
      value += char;
    }
  }
  if (quoted) throw dataError("Unclosed CSV quote");
  fields.push(value.trim());
  return fields;
}

function makeCounter(limit, label) {
  let bytes = 0;
  const counter = new Transform({
    transform(chunk, encoding, callback) {
      bytes += chunk.length;
      if (bytes > limit) {
        callback(new BacktestError("LIMIT_EXCEEDED", `${label} byte limit exceeded`, {
          retryable: false,
          details: { bytes, limit, label }
        }));
        return;
      }
      callback(null, chunk);
    }
  });
  counter.getBytes = () => bytes;
  return counter;
}

function parseTime(value, row) {
  const numeric = Number(value);
  const time = value !== "" && Number.isFinite(numeric) ? numeric : Date.parse(value);
  if (!Number.isFinite(time)) throw dataError("Invalid timestamp", row);
  return time;
}

function parseFinite(value, field, row) {
  const number = Number(value);
  if (!Number.isFinite(number)) throw dataError(`Invalid ${field}`, row);
  return number;
}

class BarSource {
  constructor(readable, options = {}) {
    if (!readable || typeof readable.pipe !== "function" || !readable[Symbol.asyncIterator]) {
      throw new TypeError("BarSource requires a readable stream");
    }
    this.readable = readable;
    this.gzip = options.gzip === true;
    this.maxBytes = options.maxBytes || 50 * 1024 * 1024;
    this.batchSize = options.batchSize || 2048;
    this.signal = options.signal;
    if (!Number.isInteger(this.maxBytes) || this.maxBytes < 1) throw new TypeError("maxBytes must be a positive integer");
    if (!Number.isInteger(this.batchSize) || this.batchSize < 1) throw new TypeError("batchSize must be a positive integer");
  }

  async *chunks() {
    const compressedCounter = makeCounter(this.maxBytes, "Compressed");
    const expandedCounter = makeCounter(this.maxBytes, "Expanded");
    const decoder = this.gzip ? createGunzip() : new Transform({
      transform(chunk, encoding, callback) { callback(null, chunk); }
    });
    const output = compressedCounter.pipe(decoder).pipe(expandedCounter);
    this.readable.on("error", (error) => compressedCounter.destroy(error));
    compressedCounter.on("error", (error) => {
      decoder.destroy(error);
      output.destroy(error);
    });
    decoder.on("error", (error) => output.destroy(error));
    output.on("error", () => {});
    const reader = readline.createInterface({ input: output, crlfDelay: Infinity });
    const columns = { time: -1, open: -1, high: -1, low: -1, close: -1, volume: -1 };
    const arrays = {
      time: new Float64Array(this.batchSize),
      open: new Float64Array(this.batchSize),
      high: new Float64Array(this.batchSize),
      low: new Float64Array(this.batchSize),
      close: new Float64Array(this.batchSize),
      volume: new Float64Array(this.batchSize)
    };
    let length = 0;
    let row = 0;
    let previousTime = -Infinity;
    let headerSeen = false;
    let completed = false;

    const emitChunk = () => {
      const chunk = {};
      for (const key of Object.keys(arrays)) chunk[key] = arrays[key].slice(0, length);
      chunk.length = length;
      return Object.freeze(chunk);
    };

    const abort = () => {
      this.readable.destroy();
      compressedCounter.destroy();
      decoder.destroy();
      output.destroy();
      reader.close();
    };
    if (this.signal && !this.signal.aborted) {
      this.signal.addEventListener("abort", abort, { once: true });
    }

    try {
      if (this.signal && this.signal.aborted) throw new BacktestError("CANCELLED", "BarSource cancelled", { retryable: false });
      this.readable.pipe(compressedCounter);
      for await (const line of reader) {
        if (this.signal && this.signal.aborted) throw new BacktestError("CANCELLED", "BarSource cancelled", { retryable: false });
        if (!line.trim()) continue;
        row += 1;
        const fields = csvFields(line);
        if (!headerSeen) {
          const names = fields.map((field) => field.toLowerCase().replace(/^\uFEFF/, ""));
          for (const key of Object.keys(columns)) columns[key] = names.indexOf(key === "time" ? "time" : key);
          if (columns.time < 0) columns.time = names.indexOf("timestamp") >= 0 ? names.indexOf("timestamp") : names.indexOf("datetime");
          if (["time", "open", "high", "low", "close"].some((key) => columns[key] < 0)) {
            throw dataError("CSV header must contain time/timestamp, open, high, low and close", row);
          }
          headerSeen = true;
          continue;
        }

        const time = parseTime(fields[columns.time], row);
        const open = parseFinite(fields[columns.open], "open", row);
        const high = parseFinite(fields[columns.high], "high", row);
        const low = parseFinite(fields[columns.low], "low", row);
        const close = parseFinite(fields[columns.close], "close", row);
        const volume = columns.volume >= 0 && fields[columns.volume] !== "" ? parseFinite(fields[columns.volume], "volume", row) : NaN;

        if (time <= previousTime) throw dataError("Timestamps must be strictly increasing", row);
        if ([open, high, low, close].some((value) => value <= 0)) throw dataError("OHLC values must be positive", row);
        if (high < Math.max(open, close)) throw dataError("high must be >= max(open, close)", row);
        if (low > Math.min(open, close)) throw dataError("low must be <= min(open, close)", row);
        if (volume < 0) throw dataError("volume must be non-negative", row);
        previousTime = time;

        const values = { time, open, high, low, close, volume };
        for (const key of Object.keys(arrays)) arrays[key][length] = values[key];
        length += 1;
        if (length === this.batchSize) {
          yield emitChunk();
          length = 0;
        }
      }
      if (this.signal && this.signal.aborted) throw new BacktestError("CANCELLED", "BarSource cancelled", { retryable: false });
      if (!headerSeen) throw dataError("CSV is empty or missing a header");
      if (length) yield emitChunk();
      completed = true;
    } catch (error) {
      if (error instanceof BacktestError) throw error;
      throw dataError("Unable to read or decompress CSV data", row || undefined, error);
    } finally {
      if (this.signal) this.signal.removeEventListener("abort", abort);
      reader.close();
      if (!completed) {
        if (!this.readable.destroyed) this.readable.destroy();
        if (!compressedCounter.destroyed) compressedCounter.destroy();
        if (!decoder.destroyed) decoder.destroy();
        if (!output.destroyed) output.destroy();
      }
    }
  }
}

module.exports = { BarSource, csvFields };
