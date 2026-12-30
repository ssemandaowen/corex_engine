import { create } from "zustand";

export type AppThemeId = "obsidian" | "slate" | "daylight";

export interface ThemeMeta {
  id: AppThemeId;
  label: string;
  description: string;
  isDark: boolean;
}

export const APP_THEMES: ThemeMeta[] = [
  { id: "obsidian", label: "Obsidian Terminal", description: "Deep low-glare dark workspace", isDark: true },
  { id: "slate", label: "Midnight Slate", description: "Cool blue-slate high-contrast dark", isDark: true },
  { id: "daylight", label: "Daylight Desk", description: "Crisp high-legibility light theme", isDark: false },
];

const THEME_STORAGE_KEY = "corex:ui-theme:v1";

function readStoredTheme(): AppThemeId {
  if (typeof window === "undefined") return "obsidian";
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (raw === "obsidian" || raw === "slate" || raw === "daylight") return raw;
  } catch {
    // Storage unavailable
  }
  return "obsidian";
}

export function applyDocumentTheme(theme: AppThemeId) {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-theme", theme);
}

interface ThemeState {
  theme: AppThemeId;
  setTheme: (theme: AppThemeId) => void;
}

const initialTheme = readStoredTheme();
applyDocumentTheme(initialTheme);

export const useThemeStore = create<ThemeState>((set) => ({
  theme: initialTheme,
  setTheme: (theme) => {
    applyDocumentTheme(theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage failures
    }
    set({ theme });
  },
}));

export function readCssToken(name: string, fallback: string): string {
  if (typeof window === "undefined" || typeof document === "undefined") return fallback;
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return value || fallback;
}
