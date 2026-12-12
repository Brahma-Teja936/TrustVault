import { apiClient, setCsrfToken } from "./apiClient";

const PREFS_KEY_PREFIX = "tv_ui_profile_prefs_";
export const PROFILE_UPDATED_EVENT = "tv:profile-updated";

export function emitProfileUpdated(detail = {}) {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(PROFILE_UPDATED_EVENT, { detail }));
  }
}

export const profileService = {
  async getProfile() {
    const resp = await apiClient.get("/api/users/profile");
    const user = resp.data?.user || resp.data?.data?.user || null;
    const saved = this.getLocalPreferences(user?.id);
    return {
      user,
      preferences: {
        displayName: user?.full_name || user?.name || "",
        email: user?.email || "",
        country: user?.country || saved.country || "United States",
        state: user?.state || saved.state || "California",
        phone: user?.phone ?? saved.phone ?? "",
        photoDataUrl: saved.photoDataUrl || "",
        notifications: {
          emailAlerts: true,
          sharingUpdates: true,
          accessEvents: true,
          revocationAlerts: true,
          securityAlerts: true,
          accountActivity: true,
          ...(saved.notifications || {}),
        },
        interfacePrefs: {
          theme: "Light",
          language: "English",
          timezone: "UTC",
          defaultViewerMode: "inline",
          defaultSharePermission: "VIEW",
          privacyHidePreviews: false,
          privacyMaskEmailInPreviews: false,
          compactTables: false,
          reduceMotion: false,
          ...(saved.interfacePrefs || {}),
        },
      },
    };
  },

  async updateProfile(userId, values) {
    const body = {
      full_name: values.displayName,
      country: values.country || "",
      state: values.state || "",
      phone: values.phone || "",
    };
    if (values.theme) {
      body.theme = values.theme;
    }
    const resp = await apiClient.patch("/api/users/profile", body);
    const updatedUser = resp.data?.user || resp.data?.data?.user || null;
    if (userId) {
      this.saveLocalPreferences(userId, {
        country: values.country,
        state: values.state,
        phone: values.phone,
      });
    }
    emitProfileUpdated({ user: updatedUser });
    return updatedUser;
  },

  async updateTheme(theme) {
    const resp = await apiClient.patch("/api/users/profile", { theme });
    return resp.data?.user || resp.data?.data?.user || null;
  },

  async initiateDeleteChallenge() {
    const resp = await apiClient.post("/api/users/account/delete/challenge");
    return resp.data;
  },

  async cancelDeleteChallenge() {
    const resp = await apiClient.post("/api/users/account/delete/cancel");
    return resp.data;
  },

  async deleteAccount(payloadOrPassword) {
    const payload =
      typeof payloadOrPassword === "string"
        ? { password: payloadOrPassword, confirm_deletion: true }
        : { ...(payloadOrPassword || {}), confirm_deletion: true };
    const resp = await apiClient.post("/api/users/account/delete", payload);
    setCsrfToken(null);
    return resp.data;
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
    if ("photoDataUrl" in partialPrefs) {
      emitProfileUpdated({ photoDataUrl: partialPrefs.photoDataUrl });
    }
    return merged;
  },
};
