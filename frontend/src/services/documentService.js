import { apiClient } from "./apiClient";
import { emitStorageUpdated } from "./dashboardService";

async function rethrowNormalizedBlobError(err) {
  const data = err?.response?.data;
  if (typeof Blob !== "undefined" && data instanceof Blob) {
    try {
      const text = await data.text();
      const parsed = JSON.parse(text);
      err.response.data = parsed;
    } catch {
      // Leave original response untouched when non-JSON
    }
  }
  throw err;
}

export const documentService = {
  async listMine(params) {
    const resp = await apiClient.get("/api/documents", { params });
    return resp.data?.documents || [];
  },

  async searchMine(params = {}) {
    const resp = await apiClient.get("/api/documents", { params });
    return {
      documents: resp.data?.documents || [],
      total: resp.data?.total ?? (resp.data?.documents || []).length,
      page: resp.data?.page ?? 1,
      limit: resp.data?.limit ?? 8,
      total_pages: resp.data?.total_pages ?? 1,
      stats: resp.data?.stats || { total: 0, shared: 0, private: 0 },
    };
  },

  async listSharedWithMe() {
    const resp = await apiClient.get("/api/documents/shared-with-me");
    return resp.data?.documents || [];
  },

  async listDeleted() {
    const resp = await apiClient.get("/api/documents/deleted");
    return resp.data?.documents || [];
  },

  async getMetadata(id) {
    const resp = await apiClient.get(`/api/documents/${id}`);
    return resp.data?.document;
  },

  async upload(file, onUploadProgress) {
    const formData = new FormData();
    formData.append("file", file);
    const resp = await apiClient.post("/api/documents/upload", formData, {
      headers: { "Content-Type": "multipart/form-data" },
      onUploadProgress,
    });
    emitStorageUpdated();
    return resp.data?.document;
  },

  async viewBlob(id, password = null) {
    try {
      if (password !== null && password !== undefined && password !== "") {
        const resp = await apiClient.post(
          `/api/documents/${id}/view`,
          { password },
          {
            responseType: "blob",
            headers: { "X-Document-Password": password },
          }
        );
        return resp.data;
      }
      const resp = await apiClient.get(`/api/documents/${id}/view`, {
        responseType: "blob",
      });
      return resp.data;
    } catch (err) {
      await rethrowNormalizedBlobError(err);
    }
  },

  async downloadBlob(id, password = null) {
    try {
      if (password !== null && password !== undefined && password !== "") {
        const resp = await apiClient.post(
          `/api/documents/${id}/download`,
          { password },
          {
            responseType: "blob",
            headers: { "X-Document-Password": password },
          }
        );
        return resp.data;
      }
      const resp = await apiClient.get(`/api/documents/${id}/download`, {
        responseType: "blob",
      });
      return resp.data;
    } catch (err) {
      await rethrowNormalizedBlobError(err);
    }
  },

  async lock(id, { password, confirmPassword }) {
    const resp = await apiClient.post(`/api/documents/${id}/lock`, {
      password,
      confirm_password: confirmPassword,
    });
    return resp.data?.document || resp.data?.data?.document;
  },

  async unlock(id, { currentPassword }) {
    const resp = await apiClient.post(`/api/documents/${id}/unlock`, {
      current_password: currentPassword,
    });
    return resp.data?.document || resp.data?.data?.document;
  },

  async changePassword(id, { currentPassword, newPassword, confirmPassword }) {
    const resp = await apiClient.patch(`/api/documents/${id}/password`, {
      current_password: currentPassword,
      new_password: newPassword,
      confirm_password: confirmPassword,
    });
    return resp.data?.document || resp.data?.data?.document;
  },

  async resetPassword(id, { accountPassword, newPassword, confirmPassword }) {
    const resp = await apiClient.post(`/api/documents/${id}/password/reset`, {
      account_password: accountPassword,
      new_password: newPassword,
      confirm_password: confirmPassword,
    });
    return resp.data?.document || resp.data?.data?.document;
  },

  async archive(id) {
    const resp = await apiClient.post(`/api/documents/${id}/archive`);
    emitStorageUpdated();
    return resp.data;
  },

  async remove(id) {
    const resp = await apiClient.delete(`/api/documents/${id}`);
    emitStorageUpdated();
    return resp.data;
  },

  async permanentlyDelete(id) {
    const resp = await apiClient.delete(`/api/documents/${id}/permanent`);
    emitStorageUpdated();
    return resp.data;
  },

  async restore(id) {
    const resp = await apiClient.post(`/api/documents/${id}/restore`);
    emitStorageUpdated();
    return resp.data;
  },
};
