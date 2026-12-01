import express from "express";
import { getAllProcesses, getHeadOverview, createProcess } from "../controllers/processController.js";
import { authenticateToken, requireRole } from "../middleware/authMiddleware.js";

const router = express.Router();

router.get("/", authenticateToken, getAllProcesses);
router.post("/", authenticateToken, requireRole("qm", "Head"), createProcess);
router.get("/head-overview", authenticateToken, getHeadOverview);

export default router;
