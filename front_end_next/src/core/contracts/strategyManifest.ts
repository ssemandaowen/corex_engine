import { z } from "zod";

export const StrategyManifestMemberSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.string(),
  classification: z.enum(["canonical", "deprecated", "internal", "removed"]),
  stability: z.enum(["stable", "experimental", "deprecated"]).optional(),
  implemented: z.boolean(),
  owner: z.string(),
  editorVisible: z.boolean().optional(),
}).passthrough();

export const StrategyManifestResponseSchema = z.object({
  success: z.literal(true),
  payload: z.object({
    apiVersion: z.string(),
    manifestSchemaVersion: z.string().optional(),
    sourceFingerprint: z.string(),
    runtime: z.object({}).passthrough().optional(),
    authoring: z.object({}).passthrough().optional(),
    editor: z.object({
      members: z.array(StrategyManifestMemberSchema).default([]),
    }).passthrough().optional(),
    parameters: z.object({}).passthrough().optional(),
    indicators: z.object({}).passthrough().optional(),
    removed: z.array(z.string()).default([]),
  }).passthrough(),
});

export type StrategyManifest = z.infer<typeof StrategyManifestResponseSchema>["payload"];
