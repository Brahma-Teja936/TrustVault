import axios from "axios";

const API_BASE = import.meta.env.VITE_API_BASE_URL || "";

// Kept strictly in memory (never localStorage) and synchronized with server-side session
let inMemoryCsrfToken = null;

export function setCsrfToken(token) {
  inMemoryCsrfToken = token || null;
}

export const apiClient = axios.create({
  baseURL: API_BASE,
  withCredentials: true,
});

export async function ensureCsrfToken() {
  if (inMemoryCsrfToken) return inMemoryCsrfToken;
  const resp = await apiClient.get("/api/auth/csrf-token");
  inMemoryCsrfToken = resp.data?.csrf_token || null;
  return inMemoryCsrfToken;
}

apiClient.interceptors.request.use(async (config) => {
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

apiClient.interceptors.response.use(
  (response) => {
    if (response.data?.csrf_token) {
      inMemoryCsrfToken = response.data.csrf_token;
    }
    return response;
  },
  async (error) => {
    const originalConfig = error?.config;
    const errText = error?.response?.data?.error || error?.response?.data?.message || "";
    if (error?.response?.status === 400 && /csrf/i.test(errText)) {
      inMemoryCsrfToken = null;
      if (originalConfig && !originalConfig._csrfRetried) {
        originalConfig._csrfRetried = true;
        try {
          const freshToken = await ensureCsrfToken();
          if (freshToken) {
            originalConfig.headers = originalConfig.headers || {};
            originalConfig.headers["X-CSRFToken"] = freshToken;
            return apiClient(originalConfig);
          }
        } catch {
          // Fall through to reject original CSRF error
        }
      }
    }
    return Promise.reject(error);
  }
);
