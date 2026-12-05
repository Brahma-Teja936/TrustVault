import axios from "axios";

const API_BASE = import.meta.env.VITE_API_BASE_URL || "";

// Kept strictly in memory (never localStorage) and synchronized with backend server-side session
let inMemoryCsrfToken = null;

export function setCsrfToken(token) {
  inMemoryCsrfToken = token || null;
}

export const api = axios.create({
  baseURL: API_BASE,
  withCredentials: true,
});

export async function ensureCsrfToken() {
  if (inMemoryCsrfToken) return inMemoryCsrfToken;
  const resp = await api.get("/api/auth/csrf-token");
  inMemoryCsrfToken = resp.data?.csrf_token || null;
  return inMemoryCsrfToken;
}

api.interceptors.request.use(async (config) => {
  const method = (config.method || "get").toLowerCase();
  if (["post", "put", "patch", "delete"].includes(method)) {
    const token = await ensureCsrfToken();
    if (token) {
      config.headers = config.headers || {};
      config.headers["X-CSRFToken"] = token;
    }
  }
  return config;
});

api.interceptors.response.use(
  (response) => {
    if (response.data?.csrf_token) {
      inMemoryCsrfToken = response.data.csrf_token;
    }
    return response;
  },
  (error) => {
    // If CSRF validation failed due to stale session, clear cached token so next request refreshes it
    if (error?.response?.status === 400 && /csrf/i.test(error?.response?.data?.error || "")) {
      inMemoryCsrfToken = null;
    }
    return Promise.reject(error);
  }
);

export const authApi = {
  me: () => api.get("/api/auth/me"),
  login: (payload) => api.post("/api/auth/login", payload),
  register: (payload) => api.post("/api/auth/register", payload),
  logout: () => api.post("/api/auth/logout"),
};

export const documentsApi = {
  listMine: () => api.get("/api/documents"),
  listSharedWithMe: () => api.get("/api/documents/shared-with-me"),
  getMetadata: (id) => api.get(`/api/documents/${id}`),
  upload: (formData) =>
    api.post("/api/documents/upload", formData, {
      headers: { "Content-Type": "multipart/form-data" },
    }),
  viewBlob: (id) => api.get(`/api/documents/${id}/view`, { responseType: "blob" }),
  downloadBlob: (id) => api.get(`/api/documents/${id}/download`, { responseType: "blob" }),
  remove: (id) => api.delete(`/api/documents/${id}`),
};

export const sharingApi = {
  searchUsers: (email) => api.get("/api/users/search", { params: { email } }),
  shareDocument: (docId, payload) => api.post(`/api/documents/${docId}/share`, payload),
  listShares: (docId, includeRevoked = true) =>
    api.get(`/api/documents/${docId}/shares`, { params: { include_revoked: includeRevoked } }),
  updatePermission: (shareId, permission) => api.patch(`/api/shares/${shareId}`, { permission }),
  revokeShare: (shareId) => api.post(`/api/shares/${shareId}/revoke`),
};

export const auditApi = {
  list: (params = {}) => api.get("/api/audit", { params }),
  listForDocument: (docId, params = {}) => api.get(`/api/audit/documents/${docId}`, { params }),
  verify: () => api.get("/api/audit/verify"),
  createCheckpoint: () => api.post("/api/audit/checkpoints"),
};

export const adminApi = {
  listUsers: () => api.get("/api/admin/users"),
  updateUserStatus: (userId, isActive) =>
    api.patch(`/api/admin/users/${userId}/status`, { is_active: isActive }),
  getAudit: (params = {}) => api.get("/api/admin/audit", { params }),
};
