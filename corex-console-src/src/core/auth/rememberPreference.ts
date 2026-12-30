const REMEMBER_PREFERENCE_KEY = "corex.auth.rememberMe";

export function readRememberMePreference(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(REMEMBER_PREFERENCE_KEY);
    if (raw === "false") return false;
    return true;
  } catch {
    return true;
  }
}

export function writeRememberMePreference(enabled: boolean): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(REMEMBER_PREFERENCE_KEY, enabled ? "true" : "false");
  } catch {
    // Storage unavailable
  }
}
