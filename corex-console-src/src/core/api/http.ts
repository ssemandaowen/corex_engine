import axios from "axios";
import { getApiBaseUrl } from "../config/runtime";
import { rotateSessionRequests, sessionRequestSignal } from "./sessionRequests";
import { toApiError, type ApiError } from "./errorFormat";

export { toApiError, type ApiError };

let accessToken: string | null = null;

export function setAccessToken(token: string | null) {
  rotateSessionRequests();
  accessToken = token;
}

export function hasAccessToken() {
  return Boolean(accessToken);
}

export const apiBaseUrl = getApiBaseUrl();

export const http = axios.create({
  baseURL: apiBaseUrl,
  timeout: 12_000,
  headers: {
    "Content-Type": "application/json",
    ...(apiBaseUrl && /ngrok/i.test(apiBaseUrl) ? { "ngrok-skip-browser-warning": "true" } : {}),
  },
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
