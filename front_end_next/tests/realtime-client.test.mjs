import test from "node:test";
import assert from "node:assert/strict";
import { CoreXRealtimeClient } from "../src/core/realtime/client.ts";

class FakeWebSocket {
  static OPEN = 1;
  static instances = [];
  readyState = 0;
  sent = [];
  onopen = null;
  onmessage = null;
  onerror = null;
  onclose = null;

  constructor(url) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  send(value) { this.sent.push(JSON.parse(value)); }
  open() { this.readyState = FakeWebSocket.OPEN; this.onopen?.(); }
  message(value) { this.onmessage?.({ data: JSON.stringify(value) }); }
  close() { this.readyState = 3; this.onclose?.(); }
}

globalThis.WebSocket = FakeWebSocket;

test("uses a short-lived ticket, subscribes after connect and deduplicates event IDs", async () => {
  FakeWebSocket.instances = [];
  let ticketCalls = 0;
  const client = new CoreXRealtimeClient(
    "ws://localhost:3000/ws",
    { acquireTicket: async () => { ticketCalls += 1; return "one-time-ticket"; } },
    (url) => new FakeWebSocket(url),
  );

  const received = [];
  client.onMessage((message) => received.push(message));
  await client.connect();

  const socket = FakeWebSocket.instances[0];
  assert.equal(ticketCalls, 1);
  const socketUrl = new URL(socket.url);
  assert.equal(socketUrl.searchParams.get("ticket"), "one-time-ticket");
  assert.equal(socketUrl.searchParams.has("token"), false);

  socket.open();
  assert.deepEqual(socket.sent[0], {
    type: "SUBSCRIBE",
    payload: { channels: ["status"], symbols: [] },
  });

  client.subscribe(["market"], ["eurusd"]);
  assert.deepEqual(socket.sent[1], {
    type: "SUBSCRIBE",
    payload: { channels: ["market"], symbols: ["eurusd"] },
  });

  const frame = {
    type: "STATUS_UPDATE",
    payload: {},
    meta: { schema: "corex.ws.v1", eventId: "evt-1", ts: 100 },
  };
  socket.message(frame);
  socket.message(frame);
  assert.equal(received.length, 1);

  client.disconnect();
});

test("drops user-owned realtime events stamped for a different authenticated user", async () => {
  FakeWebSocket.instances = [];
  const client = new CoreXRealtimeClient(
    "ws://localhost:3000/ws",
    { acquireTicket: async () => "ticket-for-user-a" },
    (url) => new FakeWebSocket(url),
    "user-a",
  );
  const received = [];
  client.onMessage((message) => received.push(message));
  await client.connect();
  const socket = FakeWebSocket.instances[0];
  socket.open();
  socket.message({
    type: "STRATEGY_START",
    payload: { runtimeId: "runtime-b" },
    meta: { schema: "corex.ws.v1", eventId: "user-b-event", userId: "user-b" },
  });
  socket.message({
    type: "STRATEGY_START",
    payload: { runtimeId: "runtime-a" },
    meta: { schema: "corex.ws.v1", eventId: "user-a-event", userId: "user-a" },
  });
  assert.equal(received.length, 1);
  assert.equal(received[0].meta.userId, "user-a");
  client.disconnect();
});

test("does not open a socket if the app disconnects while acquiring a ticket", async () => {
  FakeWebSocket.instances = [];
  let resolveTicket;
  const client = new CoreXRealtimeClient(
    "ws://localhost:3000/ws",
    { acquireTicket: () => new Promise((resolve) => { resolveTicket = resolve; }) },
    (url) => new FakeWebSocket(url),
  );

  const connecting = client.connect();
  client.disconnect();
  resolveTicket("late-ticket");
  await connecting;

  assert.equal(FakeWebSocket.instances.length, 0);
});
