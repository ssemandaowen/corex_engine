import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  Check,
  Eye,
  EyeOff,
  Monitor,
  Moon,
  RefreshCw,
  Sun,
} from "lucide-react";
import { authApi } from "../../core/api/auth";
import { toApiError } from "../../core/api/http";
import { useSession } from "../../core/auth/session";
import {
  clearRememberedSession,
  persistRememberedSession,
  readRememberMePreference,
  writeRememberMePreference,
} from "../../core/auth/persistence";
import { APP_THEMES, useThemeStore } from "../../core/theme/theme";

export interface SignInPageProps {
  startupNotice?: string | null;
}

export function SignInPage({ startupNotice = null }: SignInPageProps) {
  const establish = useSession((state) => state.establish);
  const queryClient = useQueryClient();
  const theme = useThemeStore((state) => state.theme);
  const setTheme = useThemeStore((state) => state.setTheme);

  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState<boolean>(readRememberMePreference);
  const [showPassword, setShowPassword] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  const [error, setError] = useState("");

  const mutation = useMutation({
    mutationFn: async () => {
      const trimmedEmail = email.trim();
      const payload = mode === "signup"
        ? await authApi.signUp(name.trim(), trimmedEmail, password)
        : await authApi.signIn(trimmedEmail, password, rememberMe);

      writeRememberMePreference(rememberMe);
      if (rememberMe) {
        await persistRememberedSession(payload.token);
      } else {
        await clearRememberedSession();
      }
      return payload;
    },
    onSuccess: (result) => {
      queryClient.clear();
      establish(result.token, result.user);
    },
    onError: (reason) => setError(toApiError(reason).message),
  });

  const switchMode = (nextMode: "signin" | "signup") => {
    if (nextMode === mode) return;
    setMode(nextMode);
    setError("");
    mutation.reset();
  };

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError("Enter a valid email address.");
      return;
    }
    if (mode === "signup" && name.trim().length < 2) {
      setError("Enter your name (at least 2 characters).");
      return;
    }
    if (password.length === 0) {
      setError("Enter your password.");
      return;
    }
    if (mode === "signup" && password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }

    mutation.mutate();
  };

  const cycleTheme = () => {
    const idx = APP_THEMES.findIndex((item) => item.id === theme);
    const next = APP_THEMES[(idx + 1) % APP_THEMES.length];
    if (next) setTheme(next.id);
  };

  const currentThemeMeta = APP_THEMES.find((item) => item.id === theme) ?? APP_THEMES[0];

  return (
    <main className="relative h-[100dvh] w-full overflow-y-auto overflow-x-hidden bg-[var(--cx-bg-canvas)] text-[var(--cx-text)] flex flex-col">
      {/* Subtle architectural grid & soft spotlight ambiance */}
      <div
        className="cx-auth-grid cx-auth-grid-masked pointer-events-none fixed inset-0 opacity-40"
        aria-hidden="true"
      />
      <div
        className="cx-auth-ambient pointer-events-none fixed inset-0"
        aria-hidden="true"
      />

      {/* Quiet corner theme control (no full header bar) */}
      <button
        type="button"
        className="cx-icon-btn fixed top-4 right-4 z-20 w-9 h-9 border border-[var(--cx-border)] bg-[var(--cx-bg-surface)]/80 backdrop-blur-sm"
        onClick={cycleTheme}
        title={`Switch theme (current: ${currentThemeMeta.label})`}
        aria-label={`Switch workspace theme, current ${currentThemeMeta.label}`}
      >
        {theme === "daylight" ? (
          <Sun size={15} />
        ) : theme === "slate" ? (
          <Monitor size={15} />
        ) : (
          <Moon size={15} />
        )}
      </button>

      <div className="relative z-10 flex-1 w-full flex items-center justify-center p-5 sm:p-8">
        <div className="w-full max-w-[404px] grid gap-6 cx-auth-enter">
          {/* Centered CoreX C emblem at the top of the sign-in form */}
          <div className="flex justify-center">
            <div className="relative flex items-center justify-center w-16 h-16">
              <div
                className="cx-boot-pulse absolute -inset-2 rounded-full bg-[var(--cx-accent-soft)] blur-lg"
                aria-hidden="true"
              />
              <div className="relative w-14 h-14 rounded-2xl border border-[var(--cx-border-strong)] bg-[var(--cx-bg-surface)]/95 p-2.5 shadow-[var(--cx-shadow-popover)] flex items-center justify-center">
                <img
                  src="/corex.svg"
                  alt="CoreX"
                  className="w-full h-full object-contain select-none"
                />
              </div>
            </div>
          </div>

          <section
            className="relative w-full rounded-2xl border border-[var(--cx-border)] bg-[var(--cx-bg-surface)]/95 backdrop-blur-sm shadow-[var(--cx-shadow-popover)] p-6 sm:p-7 grid gap-5"
            aria-label={mode === "signup" ? "Create account" : "Sign in"}
          >
            {/* Subtle top hairline accent */}
            <span
              className="cx-auth-topline pointer-events-none absolute top-0 left-8 right-8 h-px"
              aria-hidden="true"
            />

            <div className="text-center grid gap-1">
              <h1 className="text-[20px] font-semibold tracking-tight text-[var(--cx-text)] m-0">
                {mode === "signup" ? "Create account" : "Sign in"}
              </h1>
              <p className="text-[12.5px] text-[var(--cx-text-muted)] m-0">
                {mode === "signup"
                  ? "Set up your CoreX credentials to get started."
                  : "Enter your credentials to continue."}
              </p>
            </div>

            <div
              className="grid grid-cols-2 gap-1 p-1 rounded-lg border border-[var(--cx-border)] bg-[var(--cx-bg-sunken)]"
              role="tablist"
              aria-label="Authentication mode"
            >
              <button
                type="button"
                role="tab"
                aria-selected={mode === "signin"}
                onClick={() => switchMode("signin")}
                className={`py-2 px-3 rounded-md text-[12px] font-semibold transition-colors whitespace-nowrap ${
                  mode === "signin"
                    ? "bg-[var(--cx-bg-elevated)] text-[var(--cx-text)] border border-[var(--cx-border)]"
                    : "text-[var(--cx-text-muted)] hover:text-[var(--cx-text)] border border-transparent"
                }`}
              >
                Sign in
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "signup"}
                onClick={() => switchMode("signup")}
                className={`py-2 px-3 rounded-md text-[12px] font-semibold transition-colors whitespace-nowrap ${
                  mode === "signup"
                    ? "bg-[var(--cx-bg-elevated)] text-[var(--cx-text)] border border-[var(--cx-border)]"
                    : "text-[var(--cx-text-muted)] hover:text-[var(--cx-text)] border border-transparent"
                }`}
              >
                Create account
              </button>
            </div>

            {startupNotice && !error && (
              <div
                className="flex items-start gap-2.5 text-[12px] text-[var(--cx-warn)] px-3 py-2.5 rounded-md border border-[var(--cx-warn)]/35 bg-[var(--cx-warn-soft)]"
                role="status"
              >
                <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                <span className="leading-snug">{startupNotice}</span>
              </div>
            )}

            <form className="grid gap-4" onSubmit={handleSubmit} noValidate>
              {mode === "signup" && (
                <label className="grid gap-1.5 text-[12px] font-medium text-[var(--cx-text-secondary)]">
                  <span>Full name</span>
                  <input
                    className="cx-input"
                    autoComplete="name"
                    type="text"
                    placeholder="Your full name"
                    value={name}
                    onChange={(event) => setName(event.target.value)}
                    required
                  />
                </label>
              )}

              <label className="grid gap-1.5 text-[12px] font-medium text-[var(--cx-text-secondary)]">
                <span>Email address</span>
                <input
                  className="cx-input"
                  autoComplete="email"
                  type="email"
                  placeholder="operator@domain.com"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  required
                />
              </label>

              <label className="grid gap-1.5 text-[12px] font-medium text-[var(--cx-text-secondary)]">
                <span className="flex items-center justify-between gap-2">
                  <span>Password</span>
                  {capsLock && (
                    <span className="text-[11px] font-normal text-[var(--cx-warn)]">
                      Caps Lock is on
                    </span>
                  )}
                </span>
                <div className="relative">
                  <input
                    className="cx-input pr-10"
                    autoComplete={mode === "signup" ? "new-password" : "current-password"}
                    type={showPassword ? "text" : "password"}
                    placeholder={mode === "signup" ? "Minimum 8 characters" : "Enter your password"}
                    minLength={mode === "signup" ? 8 : undefined}
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    onKeyUp={(event) => setCapsLock(event.getModifierState("CapsLock"))}
                    required
                  />
                  <button
                    type="button"
                    className="cx-icon-btn absolute right-1 top-1/2 -translate-y-1/2 w-7 h-7"
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    onClick={() => setShowPassword((value) => !value)}
                  >
                    {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                  </button>
                </div>
              </label>

              <label
                htmlFor="corex-remember-me"
                className="flex items-center gap-2.5 px-1 py-0.5 cursor-pointer select-none group"
              >
                <span className="relative flex items-center justify-center shrink-0">
                  <input
                    id="corex-remember-me"
                    type="checkbox"
                    checked={rememberMe}
                    onChange={(event) => {
                      const next = event.target.checked;
                      setRememberMe(next);
                      writeRememberMePreference(next);
                    }}
                    className="peer sr-only"
                  />
                  <span
                    className={`w-4 h-4 rounded border flex items-center justify-center transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-[var(--cx-accent)] peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-[var(--cx-bg-surface)] ${
                      rememberMe
                        ? "bg-[var(--cx-accent)] border-[var(--cx-accent)] text-[var(--cx-accent-contrast)]"
                        : "bg-[var(--cx-bg-sunken)] border-[var(--cx-border-strong)] text-transparent group-hover:border-[var(--cx-text-muted)]"
                    }`}
                  >
                    <Check size={11} strokeWidth={2.75} />
                  </span>
                </span>
                <span className="text-[12px] text-[var(--cx-text-secondary)]">
                  Keep me signed in on this browser
                </span>
              </label>

              {error && (
                <div
                  className="flex items-start gap-2.5 text-[12px] text-[var(--cx-bad)] px-3 py-2.5 rounded-md border border-[var(--cx-bad)]/35 bg-[var(--cx-bad-soft)]"
                  role="alert"
                >
                  <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                  <span className="leading-snug">{error}</span>
                </div>
              )}

              <button
                className="cx-btn-primary w-full py-2.5"
                type="submit"
                disabled={mutation.isPending}
              >
                {mutation.isPending ? (
                  <>
                    <RefreshCw size={14} className="animate-spin" />
                    <span>{mode === "signup" ? "Creating account…" : "Signing in…"}</span>
                  </>
                ) : (
                  <>
                    <span>{mode === "signup" ? "Create account" : "Sign in"}</span>
                    <ArrowRight size={14} />
                  </>
                )}
              </button>
            </form>
          </section>
        </div>
      </div>
    </main>
  );
}
