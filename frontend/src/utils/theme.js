export const THEME_STORAGE_KEY = "tv_theme";

const VALID_THEMES = {
  light: "Light",
  dark: "Dark",
  system: "System",
};

export function normalizeThemePreference(raw) {
  if (typeof raw !== "string") return "Light";
  return VALID_THEMES[raw.trim().toLowerCase()] || "Light";
}

export function resolveEffectiveTheme(preference, systemPrefersDark) {
  const normalized = normalizeThemePreference(preference);
  if (normalized === "Dark") return "dark";
  if (normalized === "System") return systemPrefersDark ? "dark" : "light";
  return "light";
}
