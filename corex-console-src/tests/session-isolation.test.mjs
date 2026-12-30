import test from "node:test";
import assert from "node:assert/strict";
import { rotateSessionRequests, sessionRequestSignal } from "../src/core/api/sessionRequests.ts";

test("rotating authenticated sessions aborts requests from the previous identity", () => {
  const previousSessionSignal = sessionRequestSignal();
  assert.equal(previousSessionSignal.aborted, false);

  rotateSessionRequests();

  assert.equal(previousSessionSignal.aborted, true);
  assert.notEqual(sessionRequestSignal(), previousSessionSignal);
  assert.equal(sessionRequestSignal().aborted, false);
});

test("session cancellation composes with a query's own abort signal", () => {
  const queryController = new AbortController();
  const combined = sessionRequestSignal(queryController.signal);
  assert.equal(combined.aborted, false);

  queryController.abort();

  assert.equal(combined.aborted, true);
});
