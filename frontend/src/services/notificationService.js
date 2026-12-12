import { apiClient } from "./apiClient";

export const NOTIFICATIONS_UPDATED_EVENT = "tv:notifications-updated";

export function emitNotificationUnreadCount(unreadCount) {
  if (typeof window !== "undefined" && typeof unreadCount === "number") {
    window.dispatchEvent(
      new CustomEvent(NOTIFICATIONS_UPDATED_EVENT, { detail: { unreadCount } })
    );
  }
}

export const notificationService = {
  async list(limit = 100) {
    const resp = await apiClient.get("/api/notifications", { params: { limit } });
    const notifications = resp.data?.notifications || resp.data?.data?.notifications || [];
    const unreadCount =
      typeof resp.data?.unread_count === "number"
        ? resp.data.unread_count
        : notifications.filter((n) => !n.is_read).length;
    emitNotificationUnreadCount(unreadCount);
    return { notifications, unreadCount };
  },

  async markAsRead(id) {
    const resp = await apiClient.patch(`/api/notifications/${id}/read`);
    const notification = resp.data?.notification || resp.data?.data?.notification || null;
    const unreadCount = resp.data?.unread_count;
    emitNotificationUnreadCount(unreadCount);
    return { notification, unreadCount };
  },

  async markAsUnread(id) {
    const resp = await apiClient.patch(`/api/notifications/${id}/unread`);
    const notification = resp.data?.notification || resp.data?.data?.notification || null;
    const unreadCount = resp.data?.unread_count;
    emitNotificationUnreadCount(unreadCount);
    return { notification, unreadCount };
  },

  async markAllAsRead() {
    const resp = await apiClient.patch("/api/notifications/read-all");
    const unreadCount = typeof resp.data?.unread_count === "number" ? resp.data.unread_count : 0;
    emitNotificationUnreadCount(unreadCount);
    return resp.data;
  },

  async remove(id) {
    const resp = await apiClient.delete(`/api/notifications/${id}`);
    emitNotificationUnreadCount(resp.data?.unread_count);
    return resp.data;
  },

  async bulkDelete(notificationIds) {
    const resp = await apiClient.post("/api/notifications/bulk-delete", {
      notification_ids: notificationIds,
    });
    emitNotificationUnreadCount(resp.data?.unread_count);
    return resp.data;
  },

  async clearRead() {
    const resp = await apiClient.delete("/api/notifications/read");
    emitNotificationUnreadCount(resp.data?.unread_count);
    return resp.data;
  },

  async clearAll() {
    const resp = await apiClient.delete("/api/notifications");
    emitNotificationUnreadCount(0);
    return resp.data;
  },
};
