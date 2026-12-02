import mongoose from "mongoose";
import { Notification } from "../models/Notification.js";
import { requireDbConnection } from "../config/db.js";

const buildRoleVisibilityFilter = (rawRole) => {
  const role = String(rawRole || "").trim().toLowerCase();
  if (!role || role === "head" || role === "admin") {
    return null;
  }
  return [
    { targetRole: "all" },
    { targetRole: role },
    { role: role },
    { targetRole: { $exists: false } }
  ];
};

// GET /api/notifications
export const getAllNotifications = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot fetch notifications.")) return;

    const role = (req.user?.role || "").toLowerCase();
    const roleOr = buildRoleVisibilityFilter(role);
    const query = roleOr ? { $or: roleOr } : {};

    const notifications = await Notification.find(query).sort({ createdAt: -1 }).limit(50).lean();
    const unreadCount = notifications.filter((n) => !n.read).length;

    res.json({
      success: true,
      unreadCount,
      notifications
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// PATCH /api/notifications/:id/read
export const markNotificationRead = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot update notification.")) return;

    const rawId = String(req.params.id || "").trim();
    const numericId = /^\d+$/.test(rawId) ? Number(rawId) : null;
    const role = (req.user?.role || "").toLowerCase();
    const roleOr = buildRoleVisibilityFilter(role);

    const idOr = [{ id: rawId }];
    if (numericId !== null && Number.isSafeInteger(numericId)) {
      idOr.push({ id: numericId });
    }
    if (mongoose.isValidObjectId(rawId)) {
      idOr.push({ _id: rawId });
    }

    const filter = roleOr ? { $and: [{ $or: idOr }, { $or: roleOr }] } : { $or: idOr };
    const notif = await Notification.findOneAndUpdate(
      filter,
      { read: true },
      { returnDocument: "after" }
    ).lean();

    if (!notif) {
      return res.status(404).json({ success: false, message: "Notification not found" });
    }

    res.json({ success: true, notification: notif });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/notifications/mark-all-read
export const markAllNotificationsRead = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot update notifications.")) return;

    const role = (req.user?.role || "").toLowerCase();
    const roleOr = buildRoleVisibilityFilter(role);
    const filter = roleOr ? { read: false, $or: roleOr } : { read: false };

    const result = await Notification.updateMany(filter, { read: true });
    const modifiedCount = result?.modifiedCount || 0;

    res.json({ success: true, modifiedCount, message: "All notifications marked as read" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export default {
  getAllNotifications,
  markNotificationRead,
  markAllNotificationsRead
};
