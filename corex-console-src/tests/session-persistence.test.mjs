import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import {
  formatClearRememberCookie,
  formatRememberCookie,
  isTrustedSameOriginRequest,
  parseCookieHeader,
  REMEMBER_COOKIE_NAME,
  sealRememberedSession,
  unsealRememberedSession,
} from "../server/sessionCookie.ts";
import { createCorexApp } from "../server.ts";
import {
  readRememberMePreference,
  writeRememberMePreference,
} from "../src/core/auth/rememberPreference.ts";

test("sealRememberedSession and unsealRememberedSession round-trip valid payloads and reject tampering or expiry", () => {
  const secret = "unit-test-secret-key-0123456789";
  const sealed = sealRememberedSession({ token: "jwt-abc-123", exp: Date.now() + 60_000 }, secret);
  assert.ok(sealed.includes("."));
  assert.doesNotMatch(sealed, /jwt-abc-123/);

  const unsealed = unsealRememberedSession(sealed, secret);
  assert.equal(unsealed?.token, "jwt-abc-123");

  assert.equal(unsealRememberedSession(`${sealed}tamper`, secret), null);
  assert.equal(unsealRememberedSession(sealed, "different-secret-0123456789"), null);

  const expired = sealRememberedSession({ token: "jwt-old", exp: Date.now() - 1_000 }, secret);
  assert.equal(unsealRememberedSession(expired, secret), null);
});

test("cookie formatting includes HttpOnly, Secure, SameSite=None, Partitioned, and clean Max-Age=0 clearing", () => {
  const setHeader = formatRememberCookie("sealed.token.value", 3600);
  assert.match(setHeader, new RegExp(`^${REMEMBER_COOKIE_NAME}=`));
  assert.match(setHeader, /Path=\/api\/session/);
  assert.match(setHeader, /HttpOnly/);
  assert.match(setHeader, /Secure/);
  assert.match(setHeader, /SameSite=None/);
  assert.match(setHeader, /Partitioned/);
  assert.match(setHeader, /Max-Age=3600/);

  const clearHeader = formatClearRememberCookie();
  assert.match(clearHeader, /Max-Age=0/);
  assert.match(clearHeader, /HttpOnly/);
  assert.match(clearHeader, /SameSite=None/);
  assert.match(clearHeader, /Partitioned/);
});

test("isTrustedSameOriginRequest enforces custom header and matching origin host", () => {
  assert.equal(
    isTrustedSameOriginRequest({
      origin: "https://console.corex.test",
      host: "console.corex.test",
      xRequestedWith: "CoreXConsole",
    }),
    true,
  );

  assert.equal(
    isTrustedSameOriginRequest({
      origin: "https://console.corex.test",
      xForwardedHost: "console.corex.test, proxy.internal",
      host: "127.0.0.1:3000",
      xRequestedWith: "CoreXConsole",
    }),
    true,
  );

  assert.equal(
    isTrustedSameOriginRequest({
      origin: "https://evil.example",
      host: "console.corex.test",
      xRequestedWith: "CoreXConsole",
    }),
    false,
  );

  assert.equal(
    isTrustedSameOriginRequest({
      origin: "https://console.corex.test",
      host: "console.corex.test",
    }),
    false,
  );
});

test("Express session endpoints remember, restore against upstream /api/auth/me, reject revoked tokens, and forget cookies", async () => {
  let tokenActive = true;
  const upstreamUser = {
    id: "user-42",
    email: "trader@corex.test",
    name: "CoreX Trader",
    role: "operator",
  };

  const upstream = http.createServer((req, res) => {
    if (req.url === "/api/auth/signin?mode=full" && req.method === "POST") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: true, payload: { token: "valid-corex-jwt", user: upstreamUser } }));
      return;
    }
    if (req.url === "/api/auth/me" && req.method === "GET") {
      if (tokenActive && req.headers.authorization === "Bearer valid-corex-jwt") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ success: true, payload: upstreamUser }));
        return;
      }
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ success: false, message: "Unauthorized" }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const upstreamPort = upstream.address().port;

  const app = createCorexApp({
    proxyTarget: `http://127.0.0.1:${upstreamPort}`,
    sessionSecret: "integration-session-secret-0123456789",
  });
  const appServer = http.createServer(app);
  await new Promise((resolve) => appServer.listen(0, "127.0.0.1", resolve));
  const appPort = appServer.address().port;
  const baseUrl = `http://127.0.0.1:${appPort}`;

  try {
    // 0. General /api/* proxy forwarding preserves /api prefix and query string
    const proxyRes = await fetch(`${baseUrl}/api/auth/signin?mode=full`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "trader@corex.test", password: "secret" }),
    });
    assert.equal(proxyRes.status, 200);
    const proxyJson = await proxyRes.json();
    assert.equal(proxyJson.payload.token, "valid-corex-jwt");

    // 1. Remember valid token -> sets encrypted HttpOnly cookie
    const rememberRes = await fetch(`${baseUrl}/api/session/remember`, {
      method: "POST",
      headers: {
        Authorization: "Bearer valid-corex-jwt",
        Origin: baseUrl,
        "X-Requested-With": "CoreXConsole",
      },
    });
    assert.equal(rememberRes.status, 200);
    const setCookie = rememberRes.headers.get("set-cookie");
    assert.ok(setCookie);
    const cookies = parseCookieHeader(setCookie.split(";")[0]);
    const cookieValue = cookies[REMEMBER_COOKIE_NAME];
    assert.ok(cookieValue);
    assert.doesNotMatch(cookieValue, /valid-corex-jwt/);

    // 2. Restore session using cookie -> verifies with upstream and returns token + user
    const restoreRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: {
        Cookie: `${REMEMBER_COOKIE_NAME}=${encodeURIComponent(cookieValue)}`,
        Origin: baseUrl,
        "X-Requested-With": "CoreXConsole",
      },
    });
    assert.equal(restoreRes.status, 200);
    const restoreJson = await restoreRes.json();
    assert.equal(restoreJson.success, true);
    assert.equal(restoreJson.payload.token, "valid-corex-jwt");
    assert.equal(restoreJson.payload.user.email, "trader@corex.test");

    // 3. Forget session -> clears cookie
    const forgetRes = await fetch(`${baseUrl}/api/session/forget`, {
      method: "POST",
      headers: {
        Origin: baseUrl,
        "X-Requested-With": "CoreXConsole",
      },
    });
    assert.equal(forgetRes.status, 200);
    assert.match(forgetRes.headers.get("set-cookie") || "", /Max-Age=0/);

    // 4. Revoked token -> restore returns success: false and clears cookie
    tokenActive = false;
    const revokedRes = await fetch(`${baseUrl}/api/session/restore`, {
      method: "POST",
      headers: {
        Cookie: `${REMEMBER_COOKIE_NAME}=${encodeURIComponent(cookieValue)}`,
        Origin: baseUrl,
        "X-Requested-With": "CoreXConsole",
      },
    });
    assert.equal(revokedRes.status, 200);
    const revokedJson = await revokedRes.json();
    assert.equal(revokedJson.success, false);
    assert.match(revokedRes.headers.get("set-cookie") || "", /Max-Age=0/);
  } finally {
    await new Promise((resolve) => appServer.close(resolve));
    await new Promise((resolve) => upstream.close(resolve));
  }
});

test("remember-me preference stores only a non-sensitive boolean flag", () => {
  const storage = new Map();
  const prevWindow = globalThis.window;
  globalThis.window = {
    localStorage: {
      getItem: (key) => storage.get(key) ?? null,
      setItem: (key, value) => storage.set(key, String(value)),
    },
  };

  try {
    assert.equal(readRememberMePreference(), true);
    writeRememberMePreference(false);
    assert.equal(readRememberMePreference(), false);
    assert.equal(storage.get("corex.auth.rememberMe"), "false");
    writeRememberMePreference(true);
    assert.equal(readRememberMePreference(), true);
    assert.equal(storage.size, 1);
  } finally {
    globalThis.window = prevWindow;
  }
});
