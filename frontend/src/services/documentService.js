import { apiClient } from "./apiClient";

export const documentService = {
  async listMine() {
    const resp = await apiClient.get("/api/documents");
    return resp.data?.documents || [];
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
    return resp.data;
  },

  async permanentlyDelete(id) {
    const resp = await apiClient.delete(`/api/documents/${id}/permanent`);
    return resp.data;
  },

  async restore(id) {
    const resp = await apiClient.post(`/api/documents/${id}/restore`);
    return resp.data;
  },
};
