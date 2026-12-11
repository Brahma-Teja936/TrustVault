import { apiClient } from "./apiClient";
import { documentService } from "./documentService";

export const sharingService = {
  async searchUsers(email) {
    const resp = await apiClient.get("/api/users/search", { params: { email } });
    return resp.data?.users || [];
  },

  async shareDocument(docId, payload) {
    const resp = await apiClient.post(`/api/documents/${docId}/share`, payload);
    return resp.data?.share;
  },

  async listDocumentShares(docId, includeRevoked = true) {
    const resp = await apiClient.get(`/api/documents/${docId}/shares`, {
      params: { include_revoked: includeRevoked },
    });
    return resp.data?.shares || [];
  },

  async listSharedByMe() {
    const myDocs = await documentService.listMine();
    if (!myDocs.length) return [];

    const shareGroups = await Promise.all(
      myDocs.map(async (doc) => {
        try {
          const shares = await sharingService.listDocumentShares(doc.id, true);
          return shares.map((s) => ({
            ...s,
            document: {
              id: doc.id,
              original_filename: doc.original_filename,
              file_extension: doc.file_extension,
              file_size: doc.file_size,
            },
          }));
        } catch {
          return [];
        }
      })
    );

    return shareGroups
      .flat()
      .sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
  },

  async updatePermission(shareId, permission) {
    const resp = await apiClient.patch(`/api/shares/${shareId}`, { permission });
    return resp.data?.share;
  },

  async revokeShare(shareId) {
    const resp = await apiClient.post(`/api/shares/${shareId}/revoke`);
    return resp.data;
  },

  async bulkShare(docId, recipients, defaultPermission = "VIEW") {
    const resp = await apiClient.post(`/api/documents/${docId}/share/bulk`, {
      recipients,
      default_permission: defaultPermission,
    });
    return resp.data;
  },

  async bulkRevoke(docId, shareIds) {
    const resp = await apiClient.post(`/api/documents/${docId}/shares/bulk-revoke`, {
      share_ids: shareIds,
    });
    return resp.data;
  },
};
