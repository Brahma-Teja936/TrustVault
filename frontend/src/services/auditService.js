import { apiClient } from "./apiClient";

export const auditService = {
  async list(params = {}) {
    const resp = await apiClient.get("/api/audit", { params });
    return resp.data?.events || [];
  },

  async listForDocument(docId, params = {}) {
    const resp = await apiClient.get(`/api/audit/documents/${docId}`, { params });
    return resp.data?.events || [];
  },

  async verify() {
    const resp = await apiClient.get("/api/audit/verify");
    return resp.data?.verification;
  },

  async createCheckpoint() {
    const resp = await apiClient.post("/api/audit/checkpoints");
    return resp.data?.checkpoint;
  },

  async adminListUsers() {
    const resp = await apiClient.get("/api/admin/users");
    return resp.data?.users || [];
  },

  async adminUpdateUserStatus(userId, isActive) {
    const resp = await apiClient.patch(`/api/admin/users/${userId}/status`, {
      is_active: isActive,
    });
    return resp.data?.user;
  },

  async adminAudit(params = {}) {
    const resp = await apiClient.get("/api/admin/audit", { params });
    return resp.data;
  },
};
