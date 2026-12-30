import type { RealtimeMessage } from "../../../core/realtime/client";
import { publicStrategyId } from "./params";

export type ActivityCategory = "all" | "lifecycle" | "orders" | "errors";

/** Human label for the event types the strategies workspace actually receives. */
export function eventTitle(type: string) {
  const labels: Record<string, string> = {
    STRATEGY_LOADED: "Strategy loaded",
    STRATEGY_UNLOADED: "Strategy unloaded",
    STRATEGY_START: "Strategy started",
    STRATEGY_STOP: "Strategy stopped",
    STRATEGY_STATE: "Strategy state changed",
    STRATEGY_PARAMS_UPDATED: "Parameters updated",
    STRATEGY_SIGNAL: "Strategy signal",
    STRATEGY_SIGNAL_EXECUTED: "Signal executed",
    STRATEGY_METRICS_TICK: "Metrics tick",
    STRATEGY_PLOT_UPDATE: "Plot update",
    RUNTIME_STOPPED: "Runtime stopped",
    RUNTIME_FAILED: "Runtime failed",
    RUNTIME_MEMORY_WARNING: "Runtime memory warning",
    WORKER_STATE: "Worker state changed",
    ORDER_CREATED: "Order created",
    ORDER_FILLED: "Order filled",
    ORDER_REJECTED: "Order rejected",
    ORDER_CANCELLED: "Order cancelled",
    ORDER_UPDATED: "Order updated",
    POSITION_UPDATED: "Position updated",
    PORTFOLIO_UPDATED: "Portfolio updated",
    SYSTEM_LOG: "System log",
    SYSTEM_ERROR: "System error",
    MARKET_LOST: "Market connection lost",
    BROKER_DISCONNECTED: "Broker disconnected",
    BROKER_CONNECTION_LOST: "Broker connection lost",
    RISK_BREACH: "Risk breach",
    RISK_ALERT: "Risk alert",
  };
  return labels[type] || type.replaceAll("_", " ").toLowerCase();
}

export function eventDetail(message: RealtimeMessage) {
  const payload = message.payload && typeof message.payload === "object"
    ? message.payload as Record<string, unknown>
    : {};
  const value = payload.message ?? payload.reason ?? payload.error ?? payload.status
    ?? payload.symbol ?? payload.runtimeId ?? payload.jobId;
  if (value == null) return "Server event received";
  if (typeof value === "object") {
    try {
      const text = JSON.stringify(value);
      return text.length > 160 ? `${text.slice(0, 157)}…` : text;
    } catch {
      return "Server event received";
    }
  }
  return String(value).slice(0, 160);
}

export function eventTime(message: RealtimeMessage) {
  const timestamp = Number(message.meta?.ts || 0);
  return timestamp > 0 ? new Date(timestamp).toLocaleTimeString() : "Just now";
}

export function eventRuntimeId(message: RealtimeMessage) {
  if (message.meta?.runtimeId) return message.meta.runtimeId;
  const payload = message.payload && typeof message.payload === "object"
    ? message.payload as Record<string, unknown>
    : {};
  return typeof payload.runtimeId === "string" ? payload.runtimeId : "";
}

function ownIdentityValues(message: RealtimeMessage) {
  const payload = message.payload && typeof message.payload === "object"
    ? message.payload as Record<string, unknown>
    : {};
  // Intentionally omit free-text payload.message so generic logs cannot leak across strategies.
  return [
    message.meta?.strategyId,
    message.meta?.runtimeId,
    payload.strategyId,
    payload.strategyName,
    payload.name,
    payload.id,
    payload.runtimeId,
  ]
    .filter((value): value is string => typeof value === "string" && value.length > 0);
}

/**
 * An event belongs to a strategy only when the server stamped its identity
 * on the envelope/payload or when an owned runtime id matches.
 */
export function eventMatchesStrategy(
  message: RealtimeMessage,
  strategyId: string,
  runtimeIds: string[],
) {
  const plainName = publicStrategyId(strategyId);
  if (!plainName) return false;
  if (message.meta?.runtimeId && runtimeIds.includes(message.meta.runtimeId)) return true;
  const values = ownIdentityValues(message);
  return values.some((value) =>
    value === strategyId
    || value === plainName
    || value.endsWith(`::${plainName}`)
    || runtimeIds.includes(value),
  );
}

const RUNTIME_LIFECYCLE_TYPES = new Set([
  "STRATEGY_START",
  "STRATEGY_STOP",
  "STRATEGY_STATE",
  "STRATEGY_PARAMS_UPDATED",
  "STRATEGY_SIGNAL",
  "STRATEGY_SIGNAL_EXECUTED",
  "ORDER_CREATED",
  "ORDER_FILLED",
  "ORDER_REJECTED",
  "ORDER_CANCELLED",
  "ORDER_UPDATED",
]);

/**
 * Runtime events describe instance lifecycle & execution. High-frequency
 * metrics/plot ticks stay out of the activity log to prevent noise.
 */
export function isRuntimeEvent(message: RealtimeMessage) {
  const type = message.type.toUpperCase();
  if (type === "STRATEGY_METRICS_TICK" || type === "STRATEGY_PLOT_UPDATE") return false;
  return type.startsWith("RUNTIME_") || RUNTIME_LIFECYCLE_TYPES.has(type);
}

export function matchesActivityCategory(message: RealtimeMessage, category: ActivityCategory): boolean {
  if (category === "all") return true;
  const type = message.type.toUpperCase();
  if (category === "errors") {
    return type.includes("ERROR") || type.includes("FAILED") || type.includes("LOST")
      || type.includes("REJECTED") || type.includes("BREACH") || type.includes("WARNING")
      || type.includes("DISCONNECTED");
  }
  if (category === "orders") {
    return type.startsWith("ORDER_") || type.startsWith("POSITION_") || type === "STRATEGY_SIGNAL" || type === "STRATEGY_SIGNAL_EXECUTED";
  }
  return type.startsWith("STRATEGY_") || type.startsWith("RUNTIME_") || type === "WORKER_STATE";
}
