import test from "node:test";
import assert from "node:assert/strict";
import { computeSignalQuality } from "../src/core/ui/signalQuality.ts";
import { extractHeadings, parseMarkdown } from "../src/features/docs/lib/markdownParser.ts";
import { getApiBaseUrl, getWebSocketUrl } from "../src/core/config/runtime.ts";
import { toApiError } from "../src/core/api/errorFormat.ts";

test("computeSignalQuality reflects offline, connecting, stalled, degraded, and strong WebSocket states", () => {
  const now = 1_000_000;
  assert.equal(
    computeSignalQuality({ status: "offline", connectedAt: null, lastMessageAt: null, latencyMs: null, frameLagMs: 0, now }).bars,
    0,
  );
  assert.equal(
    computeSignalQuality({ status: "reconnecting", connectedAt: null, lastMessageAt: null, latencyMs: null, frameLagMs: 0, now }).bars,
    1,
  );
  assert.equal(
    computeSignalQuality({ status: "connected", connectedAt: now - 50_000, lastMessageAt: now - 40_000, latencyMs: 20, frameLagMs: 0, now }).bars,
    1,
  );
  assert.equal(
    computeSignalQuality({ status: "connected", connectedAt: now - 20_000, lastMessageAt: now - 2_000, latencyMs: 750, frameLagMs: 10, now }).bars,
    2,
  );
  assert.equal(
    computeSignalQuality({ status: "connected", connectedAt: now - 20_000, lastMessageAt: now - 2_000, latencyMs: 40, frameLagMs: 180, now }).bars,
    3,
  );
  assert.equal(
    computeSignalQuality({ status: "connected", connectedAt: now - 20_000, lastMessageAt: now - 1_000, latencyMs: 28, frameLagMs: 8, now }).bars,
    4,
  );
});

test("extractHeadings builds unique TOC anchors and ignores headings inside fenced code blocks", () => {
  const md = [
    "# Strategy API",
    "```ts",
    "# Not a heading",
    "```",
    "## Lifecycle",
    "### `onBar(bar)`",
    "### `onBar(bar)`",
  ].join("\n");

  const headings = extractHeadings(md);
  assert.equal(headings.length, 4);
  assert.deepEqual(
    headings.map((h) => h.id),
    ["strategy-api", "lifecycle", "onbarbar", "onbarbar-2"],
  );
});

test("parseMarkdown handles horizontal rules, nested lists, and tables with outer or inner pipes", () => {
  const md = [
    "---",
    "",
    "- Parent",
    "  - Child",
    "",
    "Col A | Col B",
    "--- | ---",
    "`foo` | bar",
  ].join("\n");

  const { blocks } = parseMarkdown(md);
  assert.equal(blocks[0].type, "hr");
  assert.equal(blocks[1].type, "ul");
  assert.equal(blocks[1].items[0].children[0].items[0].text, "Child");
  assert.equal(blocks[2].type, "table");
  assert.deepEqual(blocks[2].headers, ["Col A", "Col B"]);
  assert.deepEqual(blocks[2].rows, [["`foo`", "bar"]]);
});

test("runtime URL helpers derive same-origin API and WebSocket URLs for proxy routing", () => {
  const prevWindow = globalThis.window;
  globalThis.window = {
    location: { href: "https://console.example.test/", protocol: "https:" },
  };

  try {
    assert.equal(getApiBaseUrl(), "");
    assert.equal(getWebSocketUrl(), "wss://console.example.test/ws");
  } finally {
    globalThis.window = prevWindow;
  }
});

test("toApiError surfaces clear guidance when ngrok tunnel reports ERR_NGROK_8012", () => {
  const fakeAxiosError = {
    isAxiosError: true,
    message: "Request failed with status code 502",
    response: {
      status: 502,
      data: "<html>ERR_NGROK_8012 failed to connect localhost:3000</html>",
    },
  };
  const parsed = toApiError(fakeAxiosError);
  assert.equal(parsed.code, "TUNNEL_UPSTREAM_OFFLINE");
  assert.match(parsed.message, /localhost:3000/);
});
