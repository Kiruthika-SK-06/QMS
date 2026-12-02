import mongoose from "mongoose";
import { Notification } from "../models/Notification.js";
import { broadcastRealtimeEvent } from "./realtime.js";
import { generateEventId } from "./idGenerator.js";

/**
 * Persists a notification directly to MongoDB when connected and optionally
 * broadcasts a real-time SSE event without mutating process-local arrays.
 */
export async function persistNotification(entry, { broadcast = false } = {}) {
  const rawRole = entry?.targetRole || entry?.role || "all";
  const normalizedRole =
    rawRole === "all" || rawRole === "Head" ? rawRole : String(rawRole).trim();

  const notifObj = {
    id: entry?.id || generateEventId("NOTIF"),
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

  if (mongoose.connection.readyState === 1) {
    try {
      const saved = await Notification.create(notifObj);
      if (broadcast) {
        broadcastRealtimeEvent("new_notification", saved.toObject ? saved.toObject() : notifObj);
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
