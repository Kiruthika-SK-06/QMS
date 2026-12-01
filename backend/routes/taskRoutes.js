import express from "express";
import {
  getAllTasks,
  getTaskById,
  createTask,
  updateTaskStatus,
  updateTask,
  deleteTask
} from "../controllers/taskController.js";
import { authenticateToken, requireRole } from "../middleware/authMiddleware.js";

const router = express.Router();

router.get("/", authenticateToken, getAllTasks);
router.get("/:id", authenticateToken, getTaskById);
router.post("/", authenticateToken, requireRole("qm", "owner"), createTask);
router.patch("/:id/status", authenticateToken, requireRole("qm", "owner"), updateTaskStatus);
router.put("/:id", authenticateToken, requireRole("qm", "owner"), updateTask);
router.patch("/:id", authenticateToken, requireRole("qm", "owner"), updateTask);
router.delete("/:id", authenticateToken, requireRole("qm", "owner"), deleteTask);

export default router;
