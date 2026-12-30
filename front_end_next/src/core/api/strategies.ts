import {
  StrategyDetailSchema,
  StrategyListSchema,
  StrategyMutationResponseSchema,
  StrategySaveResponseSchema,
  StrategySchemaStateResponseSchema,
  ValidateResponseSchema,
  type StrategyDetail,
  type StrategySaveResult,
  type StrategySchemaState,
  type StrategySummary,
  type ValidateResult,
} from "../contracts/strategies";
import { http } from "./http";
import { StrategyManifestResponseSchema } from "../contracts/strategyManifest";

export type { StrategySummary } from "../contracts/strategies";

interface Envelope {
  success?: boolean;
  payload?: { id?: string };
  message?: string;
  error?: string;
}

function mutationId(data: unknown, fallback: string) {
  const parsed = StrategyMutationResponseSchema.safeParse(data);
  return parsed.success ? parsed.data.payload?.id || fallback : fallback;
}

export const strategiesApi = {
  async manifest() {
    const response = await http.get("/api/strategies/manifest", { headers: { "Cache-Control": "no-cache" } });
    return StrategyManifestResponseSchema.parse(response.data).payload;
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

  /** Dry-run the authoritative compiler without persisting anything. */
  async validate(id: string, code: string): Promise<ValidateResult> {
    const response = await http.post(
      `/api/strategies/${encodeURIComponent(id)}/validate`,
      { code },
    );
    return ValidateResponseSchema.parse(response.data).payload;
  },

  /** Persist source. `baseUpdatedAt` enables stale-write rejection (409). */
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

  /** Compile the stored source on demand and return its parameter schema. */
  async schemaState(id: string): Promise<StrategySchemaState> {
    const response = await http.get(`/api/strategies/${encodeURIComponent(id)}/schema`);
    return StrategySchemaStateResponseSchema.parse(response.data).payload;
  },
};
