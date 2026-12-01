import express from "express";
import {
  getAllNotifications,
  markNotificationRead,
  markAllNotificationsRead
} from "../controllers/notificationController.js";
import { authenticateToken } from "../middleware/authMiddleware.js";

const router = express.Router();

router.get("/", authenticateToken, getAllNotifications);
router.patch("/:id/read", authenticateToken, markNotificationRead);
router.post("/read-all", authenticateToken, markAllNotificationsRead);

export default router;
