// Notification service for QMS Backend API
import { parseErrorResponse } from "../utils/apiError";

const API_BASE = "/api/notifications";

const getAuthHeaders = (token) => {
  const activeToken = token || (typeof localStorage !== "undefined" ? localStorage.getItem("qms_token") : null);
  return activeToken ? { Authorization: `Bearer ${activeToken}` } : {};
};

export const notificationService = {
  /**
   * Fetch notifications
   */
  async fetchNotifications(token) {
    const res = await fetch(API_BASE, {
      headers: getAuthHeaders(token)
    });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to load notifications");
    const data = await res.json();
    return {
      notifications: data.notifications || [],
      unreadCount: data.unreadCount || 0
    };
  },

  /**
   * Mark single notification as read
   */
  async markRead(id, token) {
    const res = await fetch(`${API_BASE}/${id}/read`, {
      method: "PATCH",
      headers: getAuthHeaders(token)
    });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to mark notification as read");
    const data = await res.json();
    return data.notification;
  },

  /**
   * Mark all notifications as read
   */
  async markAllRead(token) {
    const res = await fetch(`${API_BASE}/read-all`, {
      method: "POST",
      headers: getAuthHeaders(token)
    });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to mark all as read");
    return await res.json();
  }
};
