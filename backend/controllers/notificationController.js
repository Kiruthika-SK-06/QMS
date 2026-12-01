import mongoose from "mongoose";
import { Notification } from "../models/Notification.js";
import { notificationsData } from "../data/notifications.js";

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
    const role = (req.user?.role || "").toLowerCase();
    const roleOr = buildRoleVisibilityFilter(role);

    if (mongoose.connection.readyState === 1) {
      try {
        const query = roleOr ? { $or: roleOr } : {};

        const notifications = await Notification.find(query).sort({ createdAt: -1 }).limit(50).lean();
        if (notifications && notifications.length > 0) {
          const unreadCount = notifications.filter((n) => !n.read).length;
          return res.json({
            success: true,
            unreadCount,
            notifications
          });
        }
      } catch (err) {
        console.warn("getAllNotifications DB error, using synchronized dataset:", err.message);
      }
    }

    let filtered = [...notificationsData];
    if (roleOr) {
      filtered = filtered.filter(
        (n) => !n.targetRole || n.targetRole === "all" || n.targetRole === role || n.role === role
      );
    }
    const unreadCount = filtered.filter((n) => !n.read).length;

    res.json({
      success: true,
      unreadCount,
      notifications: filtered
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// PATCH /api/notifications/:id/read
export const markNotificationRead = async (req, res) => {
  try {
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

    let notif = null;
    if (mongoose.connection.readyState === 1) {
      try {
        const filter = roleOr ? { $and: [{ $or: idOr }, { $or: roleOr }] } : { $or: idOr };
        notif = await Notification.findOneAndUpdate(
          filter,
          { read: true },
          { returnDocument: "after" }
        );
      } catch (err) {
        console.warn("markNotificationRead DB error:", err.message);
      }
    }

    const memNotif = notificationsData.find((n) => String(n.id) === rawId);
    if (memNotif) {
      memNotif.read = true;
      if (!notif) notif = memNotif;
    }

    if (!notif && mongoose.connection.readyState === 1) {
      return res.status(404).json({ success: false, message: "Notification not found" });
    }

    res.json({ success: true, notification: notif || { id: rawId, read: true } });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/notifications/mark-all-read
export const markAllNotificationsRead = async (req, res) => {
  try {
    const role = (req.user?.role || "").toLowerCase();
    const roleOr = buildRoleVisibilityFilter(role);
    let modifiedCount = 0;

    if (mongoose.connection.readyState === 1) {
      try {
        const filter = roleOr ? { read: false, $or: roleOr } : { read: false };
        const result = await Notification.updateMany(filter, { read: true });
        modifiedCount = result?.modifiedCount || 0;
      } catch (err) {
        console.warn("markAllNotificationsRead DB error:", err.message);
      }
    }

    notificationsData.forEach((n) => {
      if (!roleOr || !n.targetRole || n.targetRole === "all" || n.targetRole === role || n.role === role) {
        n.read = true;
      }
    });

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
