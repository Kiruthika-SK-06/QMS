import { Activity } from "../models/Activity.js";
import { recordActivity } from "../config/storageEngine.js";
import { requireDbConnection } from "../config/db.js";

// GET /api/activities
export const getAllActivities = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot fetch activities.")) return;

    const parsedLimit = req.query.limit ? parseInt(req.query.limit, 10) : 50;
    const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? parsedLimit : 50;

    const activities = await Activity.find({}).sort({ createdAt: -1, timestamp: -1 }).limit(limit).lean();
    res.json({
      success: true,
      count: activities.length,
      activities
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/activities
export const addActivity = async (req, res) => {
  try {
    const { text, actor, tone, title, detail } = req.body;
    if (!text) {
      return res.status(400).json({ success: false, message: "Activity text is required" });
    }

    if (!requireDbConnection(res, "Database connection unavailable. Cannot record activity.")) return;

    const activity = await recordActivity({
      title: title || "User Activity",
      text: text.trim(),
      detail: detail || "",
      actor: actor || req.user?.name || "User",
      role: req.user?.role || "Staff",
      tone: tone || "blue"
    });

    res.status(201).json({ success: true, activity });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export default {
  getAllActivities,
  addActivity
};
