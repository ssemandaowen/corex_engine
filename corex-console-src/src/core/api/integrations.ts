import {
  CapabilityDescriptorSchema,
  IntegrationDescriptorSchema,
  OperationStatusSchema,
  type CapabilityDescriptor,
  type IntegrationDescriptor,
  type OperationStatus,
} from "../contracts/integrations";
import { http } from "./http";

function unwrapPayload(data: unknown): unknown {
  if (data && typeof data === "object" && "payload" in data) {
    return (data as { payload?: unknown }).payload;
  }
  return data;
}

export const integrationsApi = {
  async listIntegrations(): Promise<IntegrationDescriptor[]> {
    const response = await http.get("/api/integrations");
    const raw = unwrapPayload(response.data);
    const items = Array.isArray(raw)
      ? raw
      : raw && typeof raw === "object"
        ? (
            (raw as { items?: unknown }).items
            ?? (raw as { integrations?: unknown }).integrations
            ?? (raw as { providers?: unknown }).providers
            ?? []
          )
        : [];
    if (!Array.isArray(items)) return [];
    return items.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const rec = item as Record<string, unknown>;
      const normalized = {
        ...rec,
        pluginId: typeof rec.pluginId === "string" && rec.pluginId.trim()
          ? rec.pluginId
          : typeof rec.id === "string"
            ? rec.id
            : "",
      };
      const parsed = IntegrationDescriptorSchema.safeParse(normalized);
      return parsed.success ? [parsed.data] : [];
    });
  },

  async listCapabilities(): Promise<CapabilityDescriptor[]> {
    const response = await http.get("/api/capabilities");
    const raw = unwrapPayload(response.data);
    const items = Array.isArray(raw)
      ? raw
      : raw && typeof raw === "object"
        ? (
            (raw as { items?: unknown }).items
            ?? (raw as { capabilities?: unknown }).capabilities
            ?? []
          )
        : [];
    if (!Array.isArray(items)) return [];
    return items.flatMap((item) => {
      if (!item || typeof item !== "object") return [];
      const rec = item as Record<string, unknown>;
      if (Array.isArray(rec.capabilities)) {
        const pluginId = typeof rec.pluginId === "string" ? rec.pluginId : typeof rec.id === "string" ? rec.id : undefined;
        const provider = typeof rec.name === "string" ? rec.name : pluginId;
        const axis = typeof rec.axis === "string" ? rec.axis : undefined;
        const providerStatus = typeof rec.status === "string" ? rec.status : undefined;
        return rec.capabilities.flatMap((cap) => {
          if (typeof cap === "string") {
            const parsed = CapabilityDescriptorSchema.safeParse({ pluginId, provider, axis, capability: cap, status: providerStatus });
            return parsed.success ? [parsed.data] : [];
          }
          if (!cap || typeof cap !== "object") return [];
          const c = cap as Record<string, unknown>;
          const capName = typeof c.capability === "string"
            ? c.capability
            : typeof c.id === "string"
              ? c.id
              : typeof c.name === "string"
                ? c.name
                : undefined;
          const parsed = CapabilityDescriptorSchema.safeParse({
            ...c,
            pluginId,
            provider,
            axis: typeof c.axis === "string" ? c.axis : axis,
            capability: capName,
            name: typeof c.name === "string" ? c.name : capName,
            supported: typeof c.supported === "boolean" ? c.supported : undefined,
            status: typeof c.status === "string"
              ? c.status
              : c.supported === false
                ? "UNSUPPORTED"
                : providerStatus?.toUpperCase(),
            description: typeof c.evidenceCapability === "string"
              ? c.evidenceCapability
              : typeof c.description === "string"
                ? c.description
                : undefined,
          });
          return parsed.success ? [parsed.data] : [];
        });
      }
      const parsed = CapabilityDescriptorSchema.safeParse(rec);
      return parsed.success ? [parsed.data] : [];
    });
  },

  async operationStatus(messageId: string, accountId: string): Promise<OperationStatus> {
    const response = await http.get(`/api/operations/${encodeURIComponent(messageId)}`, {
      params: { accountId },
    });
    const raw = unwrapPayload(response.data);
    return OperationStatusSchema.parse(raw);
  },
};
