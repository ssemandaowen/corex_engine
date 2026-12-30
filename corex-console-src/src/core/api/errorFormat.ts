export interface ApiError {
  code: string;
  message: string;
  status: number;
  details?: unknown;
  diagnostics?: unknown;
  errors?: unknown;
  runtimeIds?: string[];
}

interface AxiosLikeError {
  isAxiosError?: boolean;
  message?: string;
  response?: {
    status?: number;
    data?: unknown;
  };
}

export function detectNgrokMessage(rawBody: unknown, status: number | undefined): string | null {
  if (typeof rawBody !== "string") return null;
  if (rawBody.includes("ERR_NGROK_3200")) {
    return "The ngrok tunnel endpoint is currently offline (ERR_NGROK_3200). Start ngrok and your CoreX server, then retry.";
  }
  if (rawBody.includes("ERR_NGROK_8012") || (status === 502 && rawBody.toLowerCase().includes("ngrok"))) {
    return "The ngrok tunnel is online, but no backend service is responding at localhost:3000 yet. Start your CoreX server and retry.";
  }
  if (rawBody.includes("ERR_NGROK_") || rawBody.toLowerCase().includes("ngrok")) {
    return "The ngrok tunnel returned a gateway error. Check that your ngrok agent and CoreX server are running.";
  }
  return null;
}

export function toApiError(error: unknown): ApiError {
  if (error && typeof error === "object" && (error as AxiosLikeError).isAxiosError) {
    const axiosError = error as AxiosLikeError;
    const status = axiosError.response?.status ?? 0;
    const rawData = axiosError.response?.data;
    const ngrokError = detectNgrokMessage(rawData, status);
    if (ngrokError) {
      return {
        code: "TUNNEL_UPSTREAM_OFFLINE",
        message: ngrokError,
        status,
      };
    }

    const body = rawData && typeof rawData === "object" ? rawData as Record<string, unknown> : undefined;
    const code = typeof body?.error === "string" ? body.error : "REQUEST_FAILED";
    const codeLike = /^[A-Z0-9_]+$/.test(code);
    const detailsObj = body?.details && typeof body.details === "object" ? body.details as Record<string, unknown> : undefined;
    const rawRuntimeIds = Array.isArray(body?.runtimeIds)
      ? body.runtimeIds
      : Array.isArray(detailsObj?.runtimeIds)
        ? detailsObj.runtimeIds
        : undefined;
    const runtimeIds = rawRuntimeIds
      ? rawRuntimeIds.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      : undefined;
    const message = typeof body?.message === "string"
      ? body.message
      : !codeLike
        ? code
        : code === "INVALID_CREDENTIALS"
          ? "Email or password is incorrect, or this account is not present in the connected CoreX database."
          : status === 500 && code === "REQUEST_FAILED"
            ? "The CoreX API could not be reached or returned an unexpected server error. Check that the engine is running, then retry."
            : axiosError.message || "The request could not be completed.";
    return {
      code,
      message,
      status,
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
