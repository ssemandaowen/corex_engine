import { SignInResponseSchema, type CoreXUser } from "../contracts/auth";
import { getApiBaseUrl } from "../config/runtime";
import { authApi } from "../api/auth";
import { readRememberMePreference, writeRememberMePreference } from "./rememberPreference";

export { readRememberMePreference, writeRememberMePreference };

function sameOriginSessionSupported(): boolean {
  return !getApiBaseUrl();
}

export async function persistRememberedSession(token: string): Promise<boolean> {
  if (!token || !sameOriginSessionSupported()) return false;
  try {
    const response = await fetch("/api/session/remember", {
      method: "POST",
      credentials: "include",
      headers: {
        Authorization: `Bearer ${token}`,
        "X-Requested-With": "CoreXConsole",
      },
    });
    return response.ok;
  } catch {
    return false;
  }
}

export async function clearRememberedSession(): Promise<void> {
  if (!sameOriginSessionSupported()) return;
  try {
    await fetch("/api/session/forget", {
      method: "POST",
      credentials: "include",
      headers: {
        "X-Requested-With": "CoreXConsole",
      },
    });
  } catch {
    // Ignore network failures during cleanup
  }
}

export type RestoredSessionResult =
  | { restored: true; token: string; user: CoreXUser }
  | { restored: false; reason: "none" | "unavailable" };

export async function restorePersistedSession(): Promise<RestoredSessionResult> {
  if (sameOriginSessionSupported()) {
    try {
      const response = await fetch("/api/session/restore", {
        method: "POST",
        credentials: "include",
        headers: {
          "X-Requested-With": "CoreXConsole",
        },
      });
      if (response.ok) {
        const parsed = SignInResponseSchema.safeParse(await response.json());
        if (parsed.success) {
          return {
            restored: true,
            token: parsed.data.payload.token,
            user: parsed.data.payload.user,
          };
        }
      }
      if (response.status >= 500) {
        return { restored: false, reason: "unavailable" };
      }
      return { restored: false, reason: "none" };
    } catch {
      return { restored: false, reason: "unavailable" };
    }
  }

  // Fallback for direct cross-origin VITE_API_URL backends configured with cookie sessions
  if (!readRememberMePreference()) return { restored: false, reason: "none" };
  try {
    const user = await authApi.me();
    return { restored: true, token: "cookie-session", user };
  } catch {
    return { restored: false, reason: "none" };
  }
}
