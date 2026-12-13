import { apiClient, setCsrfToken } from "./apiClient";

export const superAdminService = {
  // Multi-stage Super Admin authentication
  async verifyEmail(email) {
    const res = await apiClient.post("/api/admin/auth/email", { email });
    return res.data?.data || res.data;
  },

  async verifyPassword(challengeId, password) {
    const res = await apiClient.post("/api/admin/auth/password", {
      challenge_id: challengeId,
      auth_token: challengeId,
      password,
    });
    return res.data?.data || res.data;
  },

  async setupSecurityQuestions(payload) {
    const res = await apiClient.post("/api/admin/auth/security-questions/setup", payload);
    if (res.data?.csrf_token) setCsrfToken(res.data.csrf_token);
    return res.data?.data || res.data;
  },

  async verifySecurityQuestions(payload) {
    const res = await apiClient.post("/api/admin/auth/security-questions/verify", payload);
    if (res.data?.csrf_token) setCsrfToken(res.data.csrf_token);
    return res.data?.data || res.data;
  },

  async updateSecurityQuestions(payload) {
    const res = await apiClient.post("/api/admin/auth/security-questions/update", payload);
    return res.data?.data || res.data;
  },

  async logout() {
    const res = await apiClient.post("/api/admin/auth/logout");
    setCsrfToken(null);
    return res.data;
  },

  async forgotPassword(email) {
    const res = await apiClient.post("/api/admin/auth/forgot-password", { email });
    return res.data;
  },

  async verifyRecoveryAnswers(payload) {
    const res = await apiClient.post("/api/admin/auth/forgot-password/verify", payload);
    return res.data;
  },

  async cancelForgotPasswordRecovery(payload) {
    const res = await apiClient.post("/api/admin/auth/forgot-password/cancel", payload);
    return res.data;
  },

  async validateResetToken(payload) {
    const res = await apiClient.post("/api/admin/auth/reset-password/validate", payload);
    return res.data;
  },

  async resetPassword(payload) {
    const res = await apiClient.post("/api/admin/auth/reset-password", payload);
    setCsrfToken(null);
    return res.data;
  },

  // 1. Dashboard Overview
  async getDashboardSummary() {
    const res = await apiClient.get("/api/admin/dashboard/summary");
    return res.data?.summary || res.data?.data?.summary || {};
  },

  // 2. Analytics & Reports
  async getAnalyticsOverview() {
    const res = await apiClient.get("/api/admin/analytics");
    return res.data?.data || res.data || {};
  },

  // 3. User Management & 4. Account Status Management
  async listUsers(params = {}) {
    const res = await apiClient.get("/api/admin/users", { params });
    return res.data?.users || [];
  },

  async getUserDetails(userId) {
    const res = await apiClient.get(`/api/admin/users/${userId}`);
    return res.data?.data || res.data || null;
  },

  async updateUserStatus(userId, active, reason = "") {
    const res = await apiClient.patch(`/api/admin/users/${userId}/status`, {
      is_active: Boolean(active),
      active: Boolean(active),
      reason,
    });
    return res.data?.user || null;
  },

  // 5. Account Recovery Monitoring & 9. Deleted Accounts & Data Retention
  async getAccountRecoveryMonitoring() {
    const res = await apiClient.get("/api/admin/recovery");
    return res.data?.recovery || res.data?.data || res.data || {};
  },

  // 6. Document Statistics (privacy-preserving aggregate metadata)
  async getDocumentStatistics() {
    const res = await apiClient.get("/api/admin/documents/statistics");
    return res.data?.statistics || res.data?.data || res.data || {};
  },

  // 7. Sharing Activity Overview
  async getSharingOverview() {
    const res = await apiClient.get("/api/admin/sharing");
    return res.data?.sharing || res.data?.data || res.data || {};
  },

  // 8. Reported Content & Spam Management
  async listReports(params = {}) {
    const res = await apiClient.get("/api/admin/reports", { params });
    return res.data?.reports || [];
  },

  async actOnReport(reportId, payload) {
    const res = await apiClient.patch(`/api/admin/reports/${reportId}`, {
      action: payload.action || payload.decision,
      decision: payload.decision || payload.action,
      reason: payload.reason ?? payload.admin_notes ?? "",
      admin_notes: payload.admin_notes ?? payload.reason ?? "",
    });
    return res.data?.report || null;
  },

  // 10. Security Monitoring & Threats
  async getSecurityEvents() {
    const res = await apiClient.get("/api/admin/security/events");
    return res.data?.security || res.data?.data || res.data || {};
  },

  // 11. Security Incident Center
  async listIncidents(status = "") {
    const res = await apiClient.get("/api/admin/incidents", {
      params: status ? { status } : {},
    });
    return res.data?.incidents || [];
  },

  async createIncident(payload) {
    const res = await apiClient.post("/api/admin/incidents", payload);
    return res.data?.incident || null;
  },

  async updateIncident(incidentId, payload) {
    const res = await apiClient.patch(`/api/admin/incidents/${incidentId}`, payload);
    return res.data?.incident || null;
  },

  // 12. Audit Logs (Immutable read-only + chain check)
  async listAuditLogs(params = {}) {
    const res = await apiClient.get("/api/admin/audit-logs", { params });
    return res.data?.data || res.data || { events: [], total: 0 };
  },

  async verifyAuditChain() {
    const res = await apiClient.get("/api/audit-logs/verify");
    return res.data?.verification || res.data || {};
  },

  // 13. Admin Activity History
  async getAdminActivityHistory(params = {}) {
    const res = await apiClient.get("/api/admin/activity", { params });
    return res.data?.events || [];
  },

  // 14. Security Policy & Access Review
  async getSecurityPolicy() {
    const res = await apiClient.get("/api/admin/security/policy");
    return res.data?.policy || res.data?.data || res.data || {};
  },

  // 15. System Health
  async getSystemHealth() {
    const res = await apiClient.get("/api/admin/system/health");
    return res.data?.health || res.data?.data || res.data || {};
  },

  // 16. API & Performance Monitoring
  async getPerformanceMonitoring() {
    const res = await apiClient.get("/api/admin/system/performance");
    return res.data?.performance || res.data?.data || res.data || {};
  },

  // 17. Backup & Recovery Monitoring
  async getBackupsOverview() {
    const res = await apiClient.get("/api/admin/system/backups");
    return res.data?.backups || res.data?.data || res.data || {};
  },

  async createBackupSnapshot(note = "") {
    const res = await apiClient.post("/api/admin/system/backups", { note });
    return res.data?.snapshot || null;
  },

  // 18. Notifications & Alerts
  async listNotifications(page = 1) {
    const res = await apiClient.get("/api/admin/notifications", { params: { page } });
    return res.data || { notifications: [], unread_count: 0 };
  },

  async markNotificationRead(id) {
    const res = await apiClient.patch(`/api/admin/notifications/${id}/read`);
    return res.data;
  },

  async markAllNotificationsRead() {
    const res = await apiClient.post("/api/admin/notifications/read-all");
    return res.data;
  },

  // 19. Admin Settings
  async getSettings() {
    const res = await apiClient.get("/api/admin/settings");
    return res.data?.settings || res.data?.data || res.data || {};
  },

  async updateSettings(payload) {
    const res = await apiClient.patch("/api/admin/settings", payload);
    return res.data?.settings || res.data?.data || res.data || {};
  },

  async changePassword(payload) {
    const res = await apiClient.post("/api/admin/settings/password", payload);
    return res.data;
  },

  // 20. Admin Profile
  async getProfile() {
    const res = await apiClient.get("/api/admin/profile");
    return res.data?.user || res.data?.profile || {};
  },

  async updateProfile(payload) {
    const res = await apiClient.patch("/api/admin/profile", payload);
    return res.data?.user || res.data?.profile || {};
  },
};
