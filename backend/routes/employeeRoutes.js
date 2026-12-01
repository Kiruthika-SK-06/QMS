import express from "express";
import { getAllEmployees, getEmployeeById, createEmployee } from "../controllers/employeeController.js";
import { authenticateToken, requireRole } from "../middleware/authMiddleware.js";

const router = express.Router();

router.get("/", authenticateToken, getAllEmployees);
router.post("/", authenticateToken, requireRole("qm"), createEmployee);
router.get("/:id", authenticateToken, getEmployeeById);

export default router;
