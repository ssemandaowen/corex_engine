import { z } from "zod";

export const UserSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  role: z.string(),
  status: z.string().optional(),
  subscriptionTier: z.string().optional(),
  lastLoginAt: z.string().nullable().optional(),
});

export const SignInResponseSchema = z.object({
  success: z.literal(true),
  payload: z.object({
    token: z.string().min(1),
    sessionId: z.string().optional(),
    user: UserSchema,
  }),
});

export type CoreXUser = z.infer<typeof UserSchema>;

export const AccountSchema = z.object({
  accountId: z.string(),
  userId: z.string(),
  type: z.enum(["paper", "live"]),
  label: z.string().nullable().optional(),
  isDefault: z.boolean().optional(),
  status: z.enum(["active", "archived"]).optional(),
});

export const AccountsResponseSchema = z.object({
  success: z.literal(true),
  payload: z.array(AccountSchema),
});

export type TradingAccount = z.infer<typeof AccountSchema>;
