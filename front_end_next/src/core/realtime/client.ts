import { z } from "zod";

export type RealtimeStatus = "offline" | "connecting" | "connected" | "reconnecting";

const RealtimeEnvelopeSchema = z.object({
  type: z.string().min(1),
  payload: z.unknown(),
  meta: z.object({
    schema: z.literal("corex.ws.v1"),
    eventId: z.string().optional(),
    ts: z.number().optional(),
    channel: z.string().optional(),
    userId: z.string().optional(),
    accountId: z.string().nullable().optional(),
    runtimeId: z.string().optional(),
    strategyId: z.string().optional(),
  }).passthrough(),
}).passthrough();

export interface RealtimeTicketProvider {
  acquireTicket: () => Promise<string>;
}

export interface RealtimeMessage {
  type: string;
  payload: unknown;
  meta?: {
    schema?: string;
    eventId?: string;
    ts?: number;
    channel?: string;
    userId?: string;
    accountId?: string | null;
    runtimeId?: string;
    strategyId?: string;
  };
}

type Listener = (message: RealtimeMessage) => void;
type StatusListener = (status: RealtimeStatus) => void;

/**
 * Browser WebSocket cannot attach an Authorization header. This client therefore
 * obtains a short-lived, single-use ticket and never places a reusable JWT in the URL.
 * The server validates the original session again when the upgrade is accepted.
 */
export class CoreXRealtimeClient {
  private socket: WebSocket | null = null;
  private listeners = new Set<Listener>();
  private statusListeners = new Set<StatusListener>();
  private seenEventIds = new Set<string>();
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private attempt = 0;
  private stopped = true;
  private channels = new Set<string>(["status"]);
  private symbols = new Set<string>();
  private readonly url: string;
  private readonly tickets: RealtimeTicketProvider;
  private readonly socketFactory: (url: string) => WebSocket;
  private readonly expectedUserId?: string;

  constructor(
    url: string,
    tickets: RealtimeTicketProvider,
    socketFactory: (url: string) => WebSocket = (url) => new WebSocket(url),
    expectedUserId?: string,
  ) {
    this.url = url;
    this.tickets = tickets;
    this.socketFactory = socketFactory;
    this.expectedUserId = expectedUserId;
  }

  onMessage(listener: Listener) { this.listeners.add(listener); return () => this.listeners.delete(listener); }
  onStatus(listener: StatusListener) { this.statusListeners.add(listener); return () => this.statusListeners.delete(listener); }

  subscribe(channels: string[], symbols: string[] = []) {
    channels.forEach((channel) => this.channels.add(channel));
    symbols.forEach((symbol) => this.symbols.add(symbol.toUpperCase()));
    this.sendSubscription("SUBSCRIBE", channels, symbols);
  }

  unsubscribe(channels: string[], symbols: string[] = []) {
    channels.forEach((channel) => this.channels.delete(channel));
    symbols.forEach((symbol) => this.symbols.delete(symbol.toUpperCase()));
    this.sendSubscription("UNSUBSCRIBE", channels, symbols);
  }

  async connect() {
    if (!this.stopped) return;
    this.stopped = false;
    await this.open();
  }

  disconnect() {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    this.socket?.close(1000, "Client shutdown");
    this.socket = null;
    this.setStatus("offline");
  }

  private async open() {
    if (this.stopped) return;
    this.setStatus(this.attempt ? "reconnecting" : "connecting");
    try {
      const ticket = await this.tickets.acquireTicket();
      if (this.stopped) return;
      if (!ticket || ticket.length > 2048) throw new Error("Invalid realtime ticket.");
      const target = new URL(this.url);
      target.searchParams.set("ticket", ticket);
      const socket = this.socketFactory(target.toString());
      this.socket = socket;
      socket.onopen = () => {
        this.attempt = 0;
        this.setStatus("connected");
        this.sendSubscription("SUBSCRIBE", [...this.channels], [...this.symbols]);
      };
      socket.onmessage = (event) => this.receive(String(event.data));
      socket.onerror = () => socket.close();
      socket.onclose = () => {
        if (this.socket === socket) this.socket = null;
        if (!this.stopped) this.scheduleReconnect();
      };
    } catch {
      this.scheduleReconnect();
    }
  }

  private receive(raw: string) {
    try {
      const parsed = RealtimeEnvelopeSchema.parse(JSON.parse(raw)) as RealtimeMessage;
      // Server-side user scoping is authoritative. This client-side check is
      // defense in depth against a misrouted user-owned event.
      if (this.expectedUserId && parsed.meta?.userId && parsed.meta.userId !== this.expectedUserId) return;
      const id = parsed.meta?.eventId;
      if (id && this.seenEventIds.has(id)) return;
      if (id) {
        this.seenEventIds.add(id);
        if (this.seenEventIds.size > 2_000) this.seenEventIds.clear();
      }
      this.listeners.forEach((listener) => listener(parsed));
    } catch {
      // Malformed frames are contained; they never take down the app shell.
    }
  }

  private sendSubscription(type: "SUBSCRIBE" | "UNSUBSCRIBE", channels: string[], symbols: string[]) {
    if (this.socket?.readyState !== WebSocket.OPEN) return;
    this.socket.send(JSON.stringify({ type, payload: { channels, symbols } }));
  }

  private scheduleReconnect() {
    if (this.stopped || this.reconnectTimer) return;
    this.setStatus("reconnecting");
    const delay = Math.min(30_000, 750 * 2 ** this.attempt);
    const jitter = Math.floor(Math.random() * Math.min(1_000, delay / 3));
    this.attempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.open();
    }, delay + jitter);
  }

  private setStatus(status: RealtimeStatus) {
    this.statusListeners.forEach((listener) => listener(status));
  }
}