import { apiClient } from "./apiClient";

export const DOCUMENT_SPAM_REASONS = [
  "Suspicious document",
  "Unwanted document",
  "Potentially malicious content",
  "Repeated unwanted sharing",
  "Other",
];

export const USER_REPORT_REASONS = [
  "Sending suspicious documents",
  "Sending unwanted or repeated files",
  "Sharing potentially malicious content",
  "Impersonation or suspicious identity",
  "Harassment or abusive behaviour",
  "Other",
];

export const spamService = {
  async listSpam(q = "") {
    const resp = await apiClient.get("/api/spam", {
      params: q.trim() ? { q: q.trim() } : undefined,
    });
    return resp.data?.items || [];
  },

  async reportDocumentAsSpam({ document_id, reason }) {
    const resp = await apiClient.post("/api/spam/documents", { document_id, reason });
    return resp.data;
  },

  async restoreFromSpam(spamId) {
    const resp = await apiClient.post(`/api/spam/${spamId}/restore`);
    return resp.data;
  },

  async removeFromSpam(spamId) {
    const resp = await apiClient.delete(`/api/spam/${spamId}`);
    return resp.data;
  },

  async reportUser(payload) {
    const resp = await apiClient.post("/api/reports/users", payload);
    return resp.data;
  },

  async listMyReports() {
    const resp = await apiClient.get("/api/reports/users/mine");
    return resp.data?.reports || [];
  },

  async listBlockedUsers() {
    const resp = await apiClient.get("/api/spam/blocked-users");
    return resp.data?.blocked_users || [];
  },

  async blockUser(userId) {
    const resp = await apiClient.post("/api/spam/blocked-users", { user_id: userId });
    return resp.data;
  },

  async unblockUser(userId) {
    const resp = await apiClient.delete(`/api/spam/blocked-users/${userId}`);
    return resp.data;
  },

  async adminGetSpamReports({ status = "ALL", limit = 100 } = {}) {
    const resp = await apiClient.get("/api/admin/spam-reports", {
      params: { status, limit },
    });
    return resp.data;
  },

  async adminReviewUserReport(reportId, { action, note = "" }) {
    const resp = await apiClient.patch(`/api/admin/user-reports/${reportId}`, { action, note });
    return resp.data;
  },
};
