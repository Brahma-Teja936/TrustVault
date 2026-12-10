import { apiClient, setCsrfToken } from "./apiClient";

export const authService = {
  async me() {
    const resp = await apiClient.get("/api/auth/me");
    if (resp.data?.csrf_token) setCsrfToken(resp.data.csrf_token);
    return resp.data;
  },

  async login(payload) {
    const resp = await apiClient.post("/api/auth/login", {
      email: payload.email,
      password: payload.password,
    });
    if (resp.data?.csrf_token) setCsrfToken(resp.data.csrf_token);
    return resp.data;
  },

  async register(payload) {
    const resp = await apiClient.post("/api/auth/register", {
      name: payload.name,
      email: payload.email,
      password: payload.password,
    });
    return resp.data;
  },

  async logout() {
    try {
      await apiClient.post("/api/auth/logout");
    } finally {
      setCsrfToken(null);
    }
  },

  async forgotPassword(email) {
    try {
      const resp = await apiClient.post("/api/auth/forgot-password", { email });
      return resp.data;
    } catch (err) {
      if (err?.response?.status === 404 || err?.response?.status === 405) {
        throw new Error(
          "Self-service password reset email delivery is not enabled on this backend. Please contact your TrustVault administrator."
        );
      }
      throw err;
    }
  },

  async resetPassword(payload) {
    try {
      const resp = await apiClient.post("/api/auth/reset-password", payload);
      return resp.data;
    } catch (err) {
      if (err?.response?.status === 404 || err?.response?.status === 405) {
        throw new Error(
          "Self-service password reset is not enabled on this backend. Please contact your TrustVault administrator."
        );
      }
      throw err;
    }
  },
};
