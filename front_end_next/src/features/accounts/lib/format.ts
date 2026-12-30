import type {
  AccountSettingDescriptor,
  AccountingPosition,
  FundsMovement,
} from "../../../core/contracts/accounts";

export function formatDecimalDisplay(value: string | null | undefined, suffix?: string | null) {
  if (value === null || value === undefined || value.trim() === "") {
    return { text: "Unavailable", unavailable: true };
  }
  return {
    text: suffix ? `${value} ${suffix}` : value,
    unavailable: false,
  };
}

export function normalizeSnapshotPositions(
  positions: Record<string, AccountingPosition> | AccountingPosition[] | undefined,
): Array<{ symbolKey: string; item: AccountingPosition }> {
  if (!positions) return [];
  if (Array.isArray(positions)) {
    return positions.map((item, index) => ({
      symbolKey: item.symbol || item.instrumentId || `POS-${index + 1}`,
      item,
    }));
  }
  return Object.entries(positions).map(([symbolKey, item]) => ({
    symbolKey: item.symbol || symbolKey,
    item,
  }));
}

export function valuationTone(status: string | null | undefined): "good" | "warn" | "bad" | "neutral" {
  const value = String(status || "").toUpperCase();
  if (["COMPLETE", "OK", "CURRENT", "VALUED", "FRESH", "AVAILABLE"].includes(value)) return "good";
  if (["UNAVAILABLE", "MISSING", "FAILED", "ERROR"].includes(value)) return "bad";
  if (["PARTIAL", "STALE", "DEGRADED", "PENDING"].includes(value)) return "warn";
  return "neutral";
}

export function prettyProvider(value: string) {
  return value.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function formatTimestamp(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const parsed = typeof value === "number" ? new Date(value) : new Date(value);
  if (Number.isNaN(parsed.getTime())) return String(value);
  return parsed.toLocaleString();
}

export function descriptorKey(descriptor: AccountSettingDescriptor): string {
  return String(descriptor.key || descriptor.field || descriptor.name || descriptor.id || "").trim();
}

export function descriptorTitle(descriptor: AccountSettingDescriptor): string {
  if (descriptor.label) return descriptor.label;
  const key = descriptorKey(descriptor);
  if (key === "maxDrawdownPct") return "Maximum drawdown (%)";
  return key
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replaceAll("_", " ")
    .replace(/^\w/, (c) => c.toUpperCase());
}

export function isSettingEditable(descriptor: AccountSettingDescriptor): boolean {
  return String(descriptor.mutability || "").toLowerCase() === "editable";
}

export function formatMovementDirection(movement: FundsMovement): "DEPOSIT" | "WITHDRAWAL" | string {
  const raw = String(movement.type || movement.direction || movement.kind || "").trim().toUpperCase();
  if (raw.includes("WITHDRAW")) return "WITHDRAWAL";
  if (raw.includes("DEPOSIT")) return "DEPOSIT";
  return raw || "MOVEMENT";
}

export function generateIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `cx-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const SECRET_KEY_PATTERN = /(secret|token|password|apikey|api_key|private|credential)/i;

export function redactObjectSecrets(value: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!value) return {};
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    result[key] = SECRET_KEY_PATTERN.test(key) ? "[REDACTED]" : entry;
  }
  return result;
}
