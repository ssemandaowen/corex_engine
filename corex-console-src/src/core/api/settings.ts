import { EngineSettingsResponseSchema, type EngineSettings } from "../contracts/settings";
import { http } from "./http";

export const settingsApi = {
  async getEngine() {
    const response = await http.get("/api/settings/engine");
    return EngineSettingsResponseSchema.parse(response.data).payload;
  },
  async updateEngine(settings: Partial<EngineSettings>) {
    const response = await http.patch("/api/settings/engine", { settings });
    return EngineSettingsResponseSchema.parse(response.data).payload;
  },
};
