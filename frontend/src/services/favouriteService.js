import { apiClient } from "./apiClient";

export const favouriteService = {
  async list() {
    const resp = await apiClient.get("/api/favourites");
    return resp.data?.favourites || [];
  },

  async add(documentId) {
    const resp = await apiClient.post("/api/favourites", { document_id: documentId });
    return resp.data?.favourite;
  },

  async remove(targetId) {
    const resp = await apiClient.delete(`/api/favourites/${targetId}`);
    return resp.data;
  },
};
