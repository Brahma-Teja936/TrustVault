import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "./AuthContext";
import { profileService } from "../services/profileService";
import {
  THEME_STORAGE_KEY,
  normalizeThemePreference,
  resolveEffectiveTheme,
} from "../utils/theme";

export { THEME_STORAGE_KEY, normalizeThemePreference, resolveEffectiveTheme };

const ThemeContext = createContext(null);

export function ThemeProvider({ children }) {
  const { user, updateUser } = useAuth();
  const [theme, setThemeState] = useState(() => {
    try {
      return normalizeThemePreference(localStorage.getItem(THEME_STORAGE_KEY) || "Light");
    } catch {
      return "Light";
    }
  });
  const [systemPrefersDark, setSystemPrefersDark] = useState(() =>
    typeof window !== "undefined" && window.matchMedia
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
      : false
  );
  const lastSyncedUserThemeRef = useRef("");

  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return undefined;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const handleChange = (event) => setSystemPrefersDark(event.matches);
    mq.addEventListener?.("change", handleChange);
    return () => mq.removeEventListener?.("change", handleChange);
  }, []);

  const resolvedTheme = useMemo(
    () => resolveEffectiveTheme(theme, systemPrefersDark),
    [theme, systemPrefersDark]
  );

  // Sync resolved theme to <html> immediately for CSS variables & dark selectors
  useEffect(() => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    root.dataset.theme = resolvedTheme;
    root.classList.toggle("dark", resolvedTheme === "dark");
    root.style.colorScheme = resolvedTheme;
  }, [resolvedTheme]);

  // Restore user's database-saved theme after login / profile hydration
  useEffect(() => {
    if (!user?.id || !user?.theme) return;
    const serverTheme = normalizeThemePreference(user.theme);
    const syncKey = `${user.id}:${serverTheme}`;
    if (lastSyncedUserThemeRef.current === syncKey) return;
    lastSyncedUserThemeRef.current = syncKey;

    setThemeState(serverTheme);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, serverTheme);
    } catch {
      // Ignore storage quota errors
    }
  }, [user?.id, user?.theme]);

  const setTheme = useCallback(
    async (nextThemeRaw) => {
      const normalized = normalizeThemePreference(nextThemeRaw);
      setThemeState(normalized);
      try {
        localStorage.setItem(THEME_STORAGE_KEY, normalized);
      } catch {
        // Ignore storage errors
      }

      if (user?.id) {
        lastSyncedUserThemeRef.current = `${user.id}:${normalized}`;
        profileService.saveLocalPreferences(user.id, {
          interfacePrefs: {
            ...(profileService.getLocalPreferences(user.id)?.interfacePrefs || {}),
            theme: normalized,
          },
        });
        try {
          const updatedUser = await profileService.updateTheme(normalized);
          if (updatedUser) {
            updateUser(updatedUser);
          } else {
            updateUser({ theme: normalized });
          }
        } catch {
          // Keep optimistic UI & browser cache if offline / transient API failure
        }
      }
      return normalized;
    },
    [user?.id, updateUser]
  );

  const value = useMemo(
    () => ({
      theme,
      resolvedTheme,
      isDark: resolvedTheme === "dark",
      setTheme,
    }),
    [theme, resolvedTheme, setTheme]
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used inside ThemeProvider");
  return ctx;
}
