"use strict";

const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../../src");
const forbidden = /require\s*\(\s*["'](?:express|pg|fs|node:fs|@utils|@core|@config)(?:\/|["'])|from\s+["'](?:express|pg|fs|node:fs|@utils|@core|@config)(?:\/|["'])/;

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    return entry.isDirectory() ? walk(file) : file.endsWith(".js") ? [file] : [];
  });
}

test("package directory resolves its declared public entry point", () => {
  const api = require("../../");
  expect(typeof api.runBacktest).toBe("function");
  expect(typeof api.resolveSpec).toBe("function");
  expect(typeof api.createBacktestEvent).toBe("function");
  expect(typeof api.MetricsAccumulator).toBe("function");
});

test("package source does not import infrastructure or forbidden aliases", () => {
  const violations = walk(root).flatMap((file) => {
    const source = fs.readFileSync(file, "utf8");
    return forbidden.test(source) ? [path.relative(root, file)] : [];
  });
  expect(violations).toEqual([]);
});
