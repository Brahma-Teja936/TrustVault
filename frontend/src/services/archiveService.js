import { apiClient, ensureCsrfToken, getInMemoryCsrfToken } from "./apiClient";

const API_BASE =
  (typeof import.meta !== "undefined" && import.meta.env?.VITE_API_BASE_URL) || "";

async function rethrowNormalizedBlobError(err) {
  const data = err?.response?.data;
  if (typeof Blob !== "undefined" && data instanceof Blob) {
    try {
      const text = await data.text();
      err.response.data = JSON.parse(text);
    } catch {
      // Leave untouched if not JSON
    }
  }
  throw err;
}

export const archiveService = {
  async getStatus(grantToken = null, signal = undefined) {
    const headers = grantToken ? { "X-Archive-Grant": grantToken } : undefined;
    const { data } = await apiClient.get("/api/archive/status", { headers, signal });
    return data?.data || data;
  },

  async setupPassword({ password, confirmPassword }) {
    const { data } = await apiClient.post("/api/archive/setup-password", {
      password,
      confirm_password: confirmPassword,
    });
    return data?.data || data;
  },

  async unlock({ password }) {
    const { data } = await apiClient.post("/api/archive/unlock", { password });
    return data?.data || data;
  },

  /**
   * Immediately revoke the current active server-side Archive grant.
   * Uses keepalive fetch when navigating away/unloading so the request finishes
   * even if the React tree unmounts or the tab closes.
   */
  async lock(grantToken = null, reason = "navigation", { keepalive = false } = {}) {
    if (keepalive && typeof window !== "undefined" && typeof fetch === "function") {
      try {
        const csrfToken = getInMemoryCsrfToken() || (await ensureCsrfToken());
        const headers = {
          "Content-Type": "application/json",
        };
        if (csrfToken) headers["X-CSRFToken"] = csrfToken;
        if (grantToken) headers["X-Archive-Grant"] = grantToken;
        await fetch(`${API_BASE}/api/archive/lock`, {
          method: "POST",
          credentials: "include",
          keepalive: true,
          headers,
          body: JSON.stringify({
            reason,
            archive_grant: grantToken || undefined,
          }),
        });
        return { locked: true };
      } catch {
        // Fallback silently on page teardown
      }
    }
    const headers = grantToken ? { "X-Archive-Grant": grantToken } : undefined;
    const { data } = await apiClient.post(
      "/api/archive/lock",
      { reason, archive_grant: grantToken || undefined },
      { headers }
    );
    return data?.data || data;
  },

  async resetPassword({ accountPassword, newPassword, confirmPassword }) {
    const { data } = await apiClient.post("/api/archive/password/reset", {
      account_password: accountPassword,
      new_password: newPassword,
      confirm_password: confirmPassword,
    });
    return data?.data || data;
  },

  async listDocuments(grantToken, signal = undefined) {
    const { data } = await apiClient.get("/api/archive/documents", {
      headers: { "X-Archive-Grant": grantToken },
      signal,
    });
    return data?.documents || data?.data?.documents || [];
  },

  async restoreDocument(documentId, grantToken) {
    const { data } = await apiClient.post(
      `/api/archive/documents/${documentId}/restore`,
      { archive_grant: grantToken },
      { headers: { "X-Archive-Grant": grantToken } }
    );
    return data;
  },

  async viewBlob(documentId, grantToken, documentPassword = null, signal = undefined) {
    const headers = { "X-Archive-Grant": grantToken };
    try {
      if (documentPassword !== null && documentPassword !== undefined && documentPassword !== "") {
        headers["X-Document-Password"] = documentPassword;
        const resp = await apiClient.post(
          `/api/archive/documents/${documentId}/view`,
          { password: documentPassword, archive_grant: grantToken },
          { responseType: "blob", headers, signal }
        );
        return resp.data;
      }
      const resp = await apiClient.get(`/api/archive/documents/${documentId}/view`, {
        responseType: "blob",
        headers,
        signal,
      });
      return resp.data;
    } catch (err) {
      await rethrowNormalizedBlobError(err);
    }
  },

  async downloadBlob(documentId, grantToken, documentPassword = null, signal = undefined) {
    const headers = { "X-Archive-Grant": grantToken };
    try {
      if (documentPassword !== null && documentPassword !== undefined && documentPassword !== "") {
        headers["X-Document-Password"] = documentPassword;
        const resp = await apiClient.post(
          `/api/archive/documents/${documentId}/download`,
          { password: documentPassword, archive_grant: grantToken },
          { responseType: "blob", headers, signal }
        );
        return resp.data;
      }
      const resp = await apiClient.get(`/api/archive/documents/${documentId}/download`, {
        responseType: "blob",
        headers,
        signal,
      });
      return resp.data;
    } catch (err) {
      await rethrowNormalizedBlobError(err);
    }
  },
};
