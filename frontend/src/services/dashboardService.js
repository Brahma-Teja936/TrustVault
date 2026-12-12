import { apiClient } from "./apiClient";

export const STORAGE_UPDATED_EVENT = "trustvault:storage-updated";

export function emitStorageUpdated() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(STORAGE_UPDATED_EVENT));
  }
}

export const DEFAULT_STORAGE_QUOTA = {
  used_bytes: 0,
  limit_bytes: 1024 * 1024 * 1024,
  remaining_bytes: 1024 * 1024 * 1024,
  usage_percentage: 0,
  file_count: 0,
  used_formatted: "0 B",
  limit_formatted: "1 GB",
  remaining_formatted: "1.00 GB",
  by_type: [],
  largest_documents: [],
};

export const dashboardService = {
  async getSummary() {
    const resp = await apiClient.get("/api/user/dashboard/summary");
    return resp.data;
  },

  async getDocuments() {
    const resp = await apiClient.get("/api/user/dashboard/documents");
    return resp.data;
  },

  async getSharing() {
    const resp = await apiClient.get("/api/user/dashboard/sharing");
    return resp.data;
  },

  async getActivity(limit = 20) {
    const resp = await apiClient.get("/api/user/dashboard/activity", { params: { limit } });
    return resp.data?.events || [];
  },

  async getStorage() {
    const resp = await apiClient.get("/api/user/dashboard/storage");
    return resp.data;
  },

  async getSecurity() {
    const resp = await apiClient.get("/api/user/dashboard/security");
    return resp.data;
  },
};
