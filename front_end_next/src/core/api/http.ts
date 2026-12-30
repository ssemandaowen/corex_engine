import axios, { AxiosError } from "axios";
import { runtimeConfig } from "../config/runtime";
import { rotateSessionRequests, sessionRequestSignal } from "./sessionRequests";

const baseURL = runtimeConfig.apiBaseUrl;

let accessToken: string | null = null;

/**
 * Every request belongs to the authenticated session active when it starts.
 * Replacing or clearing that session aborts its outstanding requests so late
 * responses cannot repopulate another user's query cache or form state.
 */
export function setAccessToken(token: string | null) {
  rotateSessionRequests();
  accessToken = token;
}

export function hasAccessToken() {
  return Boolean(accessToken);
}

export interface ApiError {
  code: string;
  message: string;
  status: number;
  details?: unknown;
  /** Compiler/save diagnostics returned alongside a failed validation. */
  diagnostics?: unknown;
  /** Field-level validation errors (e.g. parameter patch failures). */
  errors?: unknown;
  runtimeIds?: string[];
}

export const http = axios.create({
  baseURL,
  timeout: 12_000,
  headers: { "Content-Type": "application/json" },
});

http.interceptors.request.use((config) => {
  if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`;
  config.signal = sessionRequestSignal(config.signal as AbortSignal | undefined);
  return config;
});

http.interceptors.response.use(
  (response) => response,
  (error: unknown) => {
    if (axios.isAxiosError(error) && error.response?.status === 401 && accessToken) {
      setAccessToken(null);
      window.dispatchEvent(new Event("corex:unauthorized"));
    }
    return Promise.reject(error);
  },
);

export function toApiError(error: unknown): ApiError {
  if (axios.isAxiosError(error)) {
    const axiosError = error as AxiosError<{
      error?: unknown;
      message?: unknown;
      details?: unknown;
      diagnostics?: unknown;
      errors?: unknown;
      runtimeIds?: unknown;
    }>;
    const body = axiosError.response?.data;
    const code = typeof body?.error === "string" ? body.error : "REQUEST_FAILED";
    const detailsObj = body?.details && typeof body.details === "object" ? body.details as Record<string, unknown> : undefined;
    const rawRuntimeIds = Array.isArray(body?.runtimeIds)
      ? body.runtimeIds
      : Array.isArray(detailsObj?.runtimeIds)
        ? detailsObj.runtimeIds
        : undefined;
    const runtimeIds = rawRuntimeIds
      ? rawRuntimeIds.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      : undefined;
    // Some legacy routes put a human-readable sentence in `error` (for example
    // "Strategy already exists"). Preserve it instead of replacing it with the
    // generic axios status message.
    const codeLike = /^[A-Z0-9_]+$/.test(code);
    const message = typeof body?.message === "string"
      ? body.message
      : !codeLike
        ? code
        : code === "INVALID_CREDENTIALS"
          ? "Email or password is incorrect, or this account is not present in the connected CoreX database."
          : axiosError.response?.status === 500 && code === "REQUEST_FAILED"
            ? "The CoreX API could not be reached or returned an unexpected server error. Check that the engine is running, then retry."
            : axiosError.message || "The request could not be completed.";
    return {
      code,
      message,
      status: axiosError.response?.status ?? 0,
      details: body?.details,
      diagnostics: body?.diagnostics,
      errors: body?.errors,
      ...(runtimeIds ? { runtimeIds } : {}),
    };
  }
  return {
    code: "UNEXPECTED_ERROR",
    message: error instanceof Error ? error.message : "An unexpected error occurred.",
    status: 0,
  };
}

export const apiBaseUrl = baseURL;
