import test from "node:test";
import assert from "node:assert/strict";
import {
  AccountsResponseSchema,
  SignInResponseSchema,
} from "../src/core/contracts/auth.ts";

test("accepts the observed CoreX sign-in response envelope", () => {
  const parsed = SignInResponseSchema.parse({
    success: true,
    payload: {
      token: "opaque-jwt",
      sessionId: "session-1",
      user: {
        id: "user-1",
        email: "operator@example.test",
        name: "Operator",
        role: "admin",
        status: "active",
        subscriptionTier: "developer",
        lastLoginAt: null,
      },
    },
  });
  assert.equal(parsed.payload.user.role, "admin");
});

test("accepts account list records and rejects unknown account modes", () => {
  const parsed = AccountsResponseSchema.parse({
    success: true,
    payload: [{
      accountId: "account-1",
      userId: "user-1",
      type: "paper",
      label: "Paper",
      isDefault: true,
      status: "active",
    }],
  });
  assert.equal(parsed.payload[0].accountId, "account-1");

  assert.throws(() => AccountsResponseSchema.parse({
    success: true,
    payload: [{ accountId: "account-2", userId: "user-1", type: "demo" }],
  }));
});
