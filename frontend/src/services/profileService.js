import { authService } from "./authService";

const PREFS_KEY_PREFIX = "tv_ui_profile_prefs_";

export const profileService = {
  async getProfile() {
    const data = await authService.me();
    const user = data?.user;
    const saved = this.getLocalPreferences(user?.id);
    return {
      user,
      preferences: {
        displayName: saved.displayName || user?.name || "",
        email: user?.email || "",
        country: saved.country || "United States",
        state: saved.state || "California",
        phone: saved.phone || "",
        photoDataUrl: saved.photoDataUrl || "",
        notifications: saved.notifications || {
          emailAlerts: true,
          sharingUpdates: true,
          accessEvents: true,
          revocationAlerts: true,
        },
        interfacePrefs: saved.interfacePrefs || {
          compactTables: false,
          reduceMotion: false,
        },
      },
    };
  },

  getLocalPreferences(userId) {
    if (!userId) return {};
    try {
      const raw = localStorage.getItem(`${PREFS_KEY_PREFIX}${userId}`);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  },

  saveLocalPreferences(userId, partialPrefs) {
    if (!userId) return;
    const current = this.getLocalPreferences(userId);
    const merged = { ...current, ...partialPrefs };
    try {
      localStorage.setItem(`${PREFS_KEY_PREFIX}${userId}`, JSON.stringify(merged));
    } catch {
      // Ignore storage quota errors
    }
    return merged;
  },
};
