import axios from "axios";

const API_BASE =
  (typeof import.meta !== "undefined" && import.meta.env?.VITE_API_BASE_URL) || "";

export const SESSION_EXPIRED_EVENT = "tv:session-expired";

const AUTH_FLOW_API_PATHS = [
  "/api/auth/login",
  "/api/auth/register",
  "/api/auth/me",
  "/api/auth/forgot-password",
  "/api/auth/forgot-password/verify",
  "/api/auth/reset-password",
  "/api/auth/bootstrap-admin",
  "/api/admin/auth/email",
  "/api/admin/auth/email-verify",
  "/api/admin/auth/password",
  "/api/admin/auth/login",
  "/api/admin/auth/security-questions/setup",
  "/api/admin/auth/security-questions/verify",
  "/api/admin/auth/forgot-password",
  "/api/admin/auth/forgot-password/verify",
  "/api/admin/auth/forgot-password/cancel",
  "/api/admin/auth/reset-password/validate",
  "/api/admin/auth/reset-password",
];

const PUBLIC_UI_ROUTES = new Set([
  "/login",
  "/register",
  "/forgot-password",
  "/reset-password",
  "/super-admin/forgot-password",
  "/super-admin/reset-password",
]);

export function shouldHandleGlobal401(requestUrl = "", currentPathname = "/") {
  if (PUBLIC_UI_ROUTES.has(currentPathname)) {
    return false;
  }
  const cleanUrl = String(requestUrl || "").split("?")[0];
  return !AUTH_FLOW_API_PATHS.some((p) => cleanUrl.endsWith(p));
}

export function buildLoginRedirectUrl(currentPathname = "/", currentSearch = "") {
  const dest = `${currentPathname || "/dashboard"}${currentSearch || ""}`;
  if (!dest.startsWith("/") || dest.startsWith("//") || PUBLIC_UI_ROUTES.has(currentPathname)) {
    return "/login";
  }
  return `/login?next=${encodeURIComponent(dest)}`;
}

// Kept strictly in memory (never localStorage) and synchronized with server-side session
let inMemoryCsrfToken = null;
let csrfTokenPromise = null;
let sessionRedirectInFlight = false;

export function getInMemoryCsrfToken() {
  return inMemoryCsrfToken;
}

export function setCsrfToken(token) {
  inMemoryCsrfToken = token || null;
}

export function resetSessionRedirectLock() {
  sessionRedirectInFlight = false;
}

export const apiClient = axios.create({
  baseURL: API_BASE,
  withCredentials: true,
});

export async function ensureCsrfToken() {
  if (inMemoryCsrfToken) return inMemoryCsrfToken;
  if (!csrfTokenPromise) {
    csrfTokenPromise = apiClient
      .get("/api/auth/csrf-token")
      .then((resp) => {
        inMemoryCsrfToken = resp.data?.csrf_token || null;
        return inMemoryCsrfToken;
      })
      .finally(() => {
        csrfTokenPromise = null;
      });
  }
  return csrfTokenPromise;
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
    const status = error?.response?.status;
    if (typeof Blob !== "undefined" && error?.response?.data instanceof Blob) {
      try {
        const text = await error.response.data.text();
        error.response.data = JSON.parse(text);
      } catch {
        // Leave untouched if non-JSON blob
      }
    }
    const errText = error?.response?.data?.error || error?.response?.data?.message || "";

    if (status === 400 && /csrf/i.test(errText)) {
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

    if (status === 401 && typeof window !== "undefined") {
      const currentPath = window.location?.pathname || "/";
      const currentSearch = window.location?.search || "";
      if (shouldHandleGlobal401(originalConfig?.url, currentPath)) {
        inMemoryCsrfToken = null;
        if (!sessionRedirectInFlight) {
          sessionRedirectInFlight = true;
          const loginTarget = buildLoginRedirectUrl(currentPath, currentSearch);
          window.dispatchEvent(
            new CustomEvent(SESSION_EXPIRED_EVENT, { detail: { redirectTo: loginTarget } })
          );
          setTimeout(() => {
            sessionRedirectInFlight = false;
          }, 1500);
        }
      }
    }

    return Promise.reject(error);
  }
);
