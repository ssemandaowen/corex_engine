import {
  normalizeStrategyManifest,
  StrategyDetailSchema,
  StrategyListSchema,
  StrategyMutationResponseSchema,
  StrategySaveResponseSchema,
  StrategySchemaStateResponseSchema,
  ValidateResponseSchema,
  type NormalizedStrategyManifest,
  type StrategyDetail,
  type StrategySaveResult,
  type StrategySchemaState,
  type StrategySummary,
  type ValidateResult,
} from "../contracts/strategies";
import { http } from "./http";

export type { StrategySummary } from "../contracts/strategies";

interface Envelope {
  success?: boolean;
  payload?: { id?: string };
  message?: string;
  error?: string;
}

let cachedManifest: { etag: string | null; value: NormalizedStrategyManifest } | null = null;

export function clearManifestCache() {
  cachedManifest = null;
}

function mutationId(data: unknown, fallback: string) {
  const parsed = StrategyMutationResponseSchema.safeParse(data);
  return parsed.success ? parsed.data.payload?.id || fallback : fallback;
}

export const strategiesApi = {
  async manifest(): Promise<NormalizedStrategyManifest> {
    const response = await http.get("/api/strategies/manifest", {
      headers: cachedManifest?.etag ? { "If-None-Match": cachedManifest.etag } : undefined,
      validateStatus: (status) => (status >= 200 && status < 300) || status === 304,
    });
    if (response.status === 304 && cachedManifest) {
      return cachedManifest.value;
    }
    const headerEtag = typeof response.headers?.etag === "string"
      ? response.headers.etag
      : typeof response.headers?.ETag === "string"
        ? response.headers.ETag
        : null;
    const normalized = normalizeStrategyManifest(response.data, headerEtag);
    cachedManifest = {
      etag: headerEtag || normalized.etag,
      value: normalized,
    };
    return normalized;
  },

  async list(): Promise<StrategySummary[]> {
    const response = await http.get("/api/strategies");
    return StrategyListSchema.parse(response.data).payload;
  },

  async get(id: string): Promise<StrategyDetail> {
    const response = await http.get(`/api/strategies/${encodeURIComponent(id)}`);
    return StrategyDetailSchema.parse(response.data).payload;
  },

  async create(name: string): Promise<string> {
    const response = await http.post("/api/strategies", { name });
    const body = response.data as Envelope;
    if (!body.success || !body.payload?.id) {
      throw new Error(body.message || body.error || "Strategy creation failed.");
    }
    return body.payload.id;
  },

  async remove(id: string) {
    const response = await http.delete(`/api/strategies/${encodeURIComponent(id)}`);
    if (!response.data?.success) {
      throw new Error(response.data?.message || response.data?.error || "Strategy deletion failed.");
    }
  },

  async validate(id: string, code: string): Promise<ValidateResult> {
    const response = await http.post(
      `/api/strategies/${encodeURIComponent(id)}/validate`,
      { code },
    );
    return ValidateResponseSchema.parse(response.data).payload;
  },

  async save(id: string, code: string, baseUpdatedAt?: number | null): Promise<StrategySaveResult> {
    const response = await http.put(
      `/api/strategies/${encodeURIComponent(id)}`,
      { code, ...(baseUpdatedAt != null ? { baseUpdatedAt } : {}) },
    );
    return StrategySaveResponseSchema.parse(response.data).payload;
  },

  async rename(id: string, newName: string): Promise<{ id: string; updatedAt: number | null }> {
    const response = await http.patch(
      `/api/strategies/${encodeURIComponent(id)}/rename`,
      { newName },
    );
    const parsed = StrategyMutationResponseSchema.parse(response.data);
    const payload = parsed.payload;
    const nextId = payload?.id || payload?.name;
    if (!nextId) throw new Error("The server did not confirm the new strategy identity.");
    return { id: nextId, updatedAt: payload?.updatedAt ?? null };
  },

  async duplicate(id: string, name: string): Promise<string> {
    const response = await http.post(
      `/api/strategies/${encodeURIComponent(id)}/duplicate`,
      { name },
    );
    return mutationId(response.data, name);
  },

  async updateMetadata(id: string, description: string) {
    const response = await http.patch(
      `/api/strategies/${encodeURIComponent(id)}/metadata`,
      { description },
    );
    return StrategyMutationResponseSchema.parse(response.data).payload;
  },

  async schemaState(id: string): Promise<StrategySchemaState> {
    const response = await http.get(`/api/strategies/${encodeURIComponent(id)}/schema`);
    return StrategySchemaStateResponseSchema.parse(response.data).payload;
  },
};
