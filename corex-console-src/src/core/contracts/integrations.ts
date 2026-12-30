import { z } from "zod";

export const IntegrationCapabilityEntrySchema = z.union([
  z.string(),
  z.object({
    id: z.string().optional(),
    capability: z.string().optional(),
    name: z.string().optional(),
    supported: z.boolean().optional(),
    status: z.string().optional(),
    evidenceCapability: z.string().optional(),
    description: z.string().optional(),
  }).passthrough(),
]);

export const IntegrationDescriptorSchema = z.object({
  pluginId: z.string().min(1),
  id: z.string().optional(),
  name: z.string().optional(),
  displayName: z.string().optional(),
  description: z.string().optional(),
  version: z.string().optional(),
  axis: z.string().optional(),
  axes: z.array(z.string()).optional(),
  status: z.string().optional(),
  verified: z.boolean().optional(),
  capabilities: z.array(IntegrationCapabilityEntrySchema).optional(),
}).passthrough();

export const CapabilityDescriptorSchema = z.object({
  pluginId: z.string().optional(),
  provider: z.string().optional(),
  capability: z.string().optional(),
  name: z.string().optional(),
  axis: z.string().optional(),
  status: z.string().optional(),
  supported: z.boolean().optional(),
  description: z.string().optional(),
}).passthrough();

export const OperationStatusSchema = z.object({
  messageId: z.string().optional(),
  accountId: z.string().nullable().optional(),
  status: z.string().optional(),
  state: z.string().optional(),
  acknowledged: z.boolean().optional(),
  executed: z.boolean().optional(),
  filled: z.boolean().optional(),
  pluginId: z.string().optional(),
  operation: z.string().optional(),
  command: z.string().optional(),
  error: z.string().nullable().optional(),
  createdAt: z.union([z.string(), z.number()]).nullable().optional(),
  updatedAt: z.union([z.string(), z.number()]).nullable().optional(),
}).passthrough();

export type IntegrationDescriptor = z.infer<typeof IntegrationDescriptorSchema>;
export type CapabilityDescriptor = z.infer<typeof CapabilityDescriptorSchema>;
export type OperationStatus = z.infer<typeof OperationStatusSchema>;
