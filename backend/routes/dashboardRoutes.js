import express from "express";
import { getDashboardStats, getDynamicProgress } from "../controllers/dashboardController.js";
import { authenticateToken } from "../middleware/authMiddleware.js";

const router = express.Router();

router.get("/stats", authenticateToken, getDashboardStats);
router.get("/progress", authenticateToken, getDynamicProgress);

export default router;
