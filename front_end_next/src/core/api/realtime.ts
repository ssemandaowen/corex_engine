import { z } from "zod";
import { http } from "./http";

const TicketResponseSchema = z.object({
  success: z.literal(true),
  payload: z.object({
    ticket: z.string().min(32),
    expiresAt: z.number().int().positive(),
  }),
});

export const realtimeApi = {
  async acquireTicket() {
    const response = await http.post("/api/auth/ws-ticket");
    return TicketResponseSchema.parse(response.data).payload.ticket;
  },
};
