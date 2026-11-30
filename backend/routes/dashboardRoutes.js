import express from "express";
import { getDashboardStats, getDynamicProgress } from "../controllers/dashboardController.js";

const router = express.Router();

router.get("/stats", getDashboardStats);
router.get("/progress", getDynamicProgress);

export default router;
