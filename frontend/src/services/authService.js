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

  async getPredefinedSecurityQuestions() {
    const resp = await apiClient.get("/api/auth/security-questions/predefined");
    return resp.data?.questions || [];
  },

  async getSecurityQuestionsStatus() {
    const resp = await apiClient.get("/api/auth/security-questions/status");
    return resp.data?.security_questions;
  },

  async setupSecurityQuestions(payload) {
    const resp = await apiClient.post("/api/auth/security-questions/setup", payload);
    return resp.data;
  },

  async verifyManageSecurityQuestions(payload) {
    const resp = await apiClient.post("/api/auth/security-questions/verify-manage", payload);
    return resp.data;
  },

  async updateSecurityQuestions(payload) {
    const resp = await apiClient.put("/api/auth/security-questions", payload);
    return resp.data;
  },

  async verifyCurrentPasswordForChange(currentPassword) {
    const resp = await apiClient.post("/api/auth/change-password/verify-password", {
      current_password: currentPassword,
    });
    return resp.data;
  },

  async verifySecurityAnswersForChange(payload) {
    const resp = await apiClient.post("/api/auth/change-password/verify-answers", payload);
    return resp.data;
  },

  async changePassword(payload) {
    const resp = await apiClient.post("/api/auth/change-password", payload);
    if (resp.data?.csrf_token) {
      setCsrfToken(resp.data.csrf_token);
    }
    return resp.data;
  },

  async forgotPassword(email) {
    const resp = await apiClient.post("/api/auth/forgot-password", { email });
    return resp.data;
  },

  async verifyRecoveryAnswers(payload) {
    const resp = await apiClient.post("/api/auth/forgot-password/verify", payload);
    return resp.data;
  },

  async cancelForgotPasswordRecovery(payload) {
    const resp = await apiClient.post("/api/auth/forgot-password/cancel", payload);
    return resp.data;
  },

  async resetPassword(payload) {
    const resp = await apiClient.post("/api/auth/reset-password", payload);
    setCsrfToken(null);
    return resp.data;
  },

  async startAccountRecovery(email) {
    const resp = await apiClient.post("/api/auth/account-recovery/start", { email });
    return resp.data;
  },

  async verifyRecoveryPassword(payload) {
    const resp = await apiClient.post("/api/auth/account-recovery/verify-password", payload);
    return resp.data;
  },

  async setupRecoverySecurityQuestions(payload) {
    const resp = await apiClient.post("/api/auth/account-recovery/setup-security-questions", payload);
    return resp.data;
  },

  async completeAccountRecovery(payload) {
    const resp = await apiClient.post("/api/auth/account-recovery/verify-security-questions", payload);
    return resp.data;
  },

  async cancelAccountRecovery(recoveryToken) {
    const resp = await apiClient.post("/api/auth/account-recovery/cancel", {
      recovery_token: recoveryToken || "",
    });
    return resp.data;
  },
};
