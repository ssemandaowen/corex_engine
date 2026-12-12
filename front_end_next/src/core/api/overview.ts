import { FeedMetricsSchema, SystemHeartbeatSchema } from "../contracts/overview";
import { http } from "./http";

export const overviewApi = {
  async heartbeat() {
    const response = await http.get("/api/system/heartbeat");
    const body = response.data as { success?: boolean; payload?: unknown };
    if (!body.success) throw new Error("The engine did not return a health snapshot.");
    return SystemHeartbeatSchema.parse(body.payload);
  },
  async feedMetrics() {
    const response = await http.get("/api/system/feed/metrics");
    const body = response.data as { success?: boolean; payload?: unknown };
    if (!body.success) throw new Error("The engine did not return feed metrics.");
    return FeedMetricsSchema.parse(body.payload);
  },
};
