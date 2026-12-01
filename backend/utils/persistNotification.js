import mongoose from "mongoose";
import { Notification } from "../models/Notification.js";
import { notificationsData } from "../data/notifications.js";
import { broadcastRealtimeEvent } from "./realtime.js";

/**
 * Persists a notification to MongoDB when connected and mirrors it to the
 * shared in-memory notification feed so no notification records are silently lost.
 */
export async function persistNotification(entry, { broadcast = false } = {}) {
  const rawRole = entry?.targetRole || entry?.role || "all";
  const normalizedRole =
    rawRole === "all" || rawRole === "Head" ? rawRole : String(rawRole).trim();

  const notifObj = {
    id: entry?.id || `NOTIF-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    title: entry?.title || "QMS Notification",
    message: entry?.message || entry?.text || "",
    text: entry?.text || entry?.message || "",
    targetRole: normalizedRole,
    role: normalizedRole,
    time: entry?.time || "Just now",
    read: Boolean(entry?.read),
    link: entry?.link,
    createdAt: entry?.createdAt || new Date().toISOString()
  };

  notificationsData.unshift(notifObj);

  if (mongoose.connection.readyState === 1) {
    try {
      const saved = await Notification.create(notifObj);
      if (broadcast) {
        broadcastRealtimeEvent("new_notification", notifObj);
      }
      return saved;
    } catch (err) {
      console.warn("Notification DB log error:", err.message);
    }
  } else if (broadcast) {
    broadcastRealtimeEvent("new_notification", notifObj);
  }

  return notifObj;
}

export default persistNotification;
