import { apiClient } from "./apiClient";
import { emitStorageUpdated } from "./dashboardService";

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

  async viewBlob(id) {
    const resp = await apiClient.get(`/api/documents/${id}/view`, {
      responseType: "blob",
    });
    return resp.data;
  },

  async downloadBlob(id) {
    const resp = await apiClient.get(`/api/documents/${id}/download`, {
      responseType: "blob",
    });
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
