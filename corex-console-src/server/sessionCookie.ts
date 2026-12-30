import crypto from "node:crypto";

export const REMEMBER_COOKIE_NAME = "corex_remember";
export const REMEMBER_COOKIE_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export interface RememberedSessionPayload {
  token: string;
  exp: number;
}

const fallbackSecret = crypto.randomBytes(32);

function deriveKey(secretInput?: string): Buffer {
  const configured = (secretInput ?? process.env.COREX_SESSION_SECRET ?? "").trim();
  if (configured.length >= 16) {
    return crypto.createHash("sha256").update(configured, "utf8").digest();
  }
  return fallbackSecret;
}

export function sealRememberedSession(
  payload: RememberedSessionPayload,
  secretInput?: string,
): string {
  const key = deriveKey(secretInput);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const plaintext = JSON.stringify(payload);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString("base64url"), tag.toString("base64url"), encrypted.toString("base64url")].join(".");
}

export function unsealRememberedSession(
  sealed: string | undefined,
  secretInput?: string,
  now: number = Date.now(),
): RememberedSessionPayload | null {
  if (!sealed || typeof sealed !== "string") return null;
  const parts = sealed.split(".");
  if (parts.length !== 3) return null;

  try {
    const iv = Buffer.from(parts[0], "base64url");
    const tag = Buffer.from(parts[1], "base64url");
    const ciphertext = Buffer.from(parts[2], "base64url");
    if (iv.length !== 12 || tag.length !== 16 || ciphertext.length === 0) return null;

    const key = deriveKey(secretInput);
    const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
    const parsed = JSON.parse(decrypted) as Partial<RememberedSessionPayload>;
    if (typeof parsed.token !== "string" || parsed.token.length === 0) return null;
    if (typeof parsed.exp !== "number" || !Number.isFinite(parsed.exp) || parsed.exp <= now) return null;
    return { token: parsed.token, exp: parsed.exp };
  } catch {
    return null;
  }
}

export function parseCookieHeader(header: string | undefined): Record<string, string> {
  if (!header) return {};
  const out: Record<string, string> = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const rawValue = part.slice(idx + 1).trim();
    try {
      out[name] = decodeURIComponent(rawValue);
    } catch {
      out[name] = rawValue;
    }
  }
  return out;
}

export function formatRememberCookie(value: string, maxAgeSeconds: number): string {
  const safeValue = encodeURIComponent(value);
  return [
    `${REMEMBER_COOKIE_NAME}=${safeValue}`,
    "Path=/api/session",
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`,
    "HttpOnly",
    "Secure",
    "SameSite=None",
    "Partitioned",
  ].join("; ");
}

export function formatClearRememberCookie(): string {
  return formatRememberCookie("", 0);
}

export function isTrustedSameOriginRequest(headers: {
  origin?: string;
  referer?: string;
  host?: string;
  xForwardedHost?: string;
  xRequestedWith?: string;
}): boolean {
  if ((headers.xRequestedWith ?? "").trim() !== "CoreXConsole") return false;

  const expectedHost = (headers.xForwardedHost ?? headers.host ?? "")
    .split(",")[0]
    ?.trim()
    .toLowerCase();
  if (!expectedHost) return false;

  const candidateUrl = (headers.origin ?? headers.referer ?? "").trim();
  if (!candidateUrl) return true;

  try {
    const parsed = new URL(candidateUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    return parsed.host.toLowerCase() === expectedHost;
  } catch {
    return false;
  }
}
