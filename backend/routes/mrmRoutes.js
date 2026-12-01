import express from "express";
import {
  getAllMRMs,
  syncMRMs,
  getMRMById,
  createMRM,
  scheduleMRM,
  updateMRM,
  saveMoM,
  uploadMoMFile,
  downloadMoMFile,
  requestApproval,
  submitForApproval,
  approveMRM,
  requestChangesMRM,
  rejectMRM,
  resubmitMRM,
  shareMeetingEmail,
  shareMRM,
  acknowledgeMRM,
  archiveMRM,
  deleteMRM
} from "../controllers/mrmController.js";
import { authenticateToken, requireRole } from "../middleware/authMiddleware.js";
import { upload } from "../utils/upload.js";

const router = express.Router();

router.get("/", authenticateToken, getAllMRMs);
router.post("/sync", authenticateToken, syncMRMs);
router.get("/:id", authenticateToken, getMRMById);
router.post("/", authenticateToken, requireRole("qm"), createMRM);

// Approval request endpoints (QMS Coordinator)
router.post("/:id/request-approval", authenticateToken, requireRole("qm"), requestApproval);
router.post("/:id/submit-approval", authenticateToken, requireRole("qm"), requestApproval);
router.put("/:id/submit-approval", authenticateToken, requireRole("qm"), requestApproval);

// Decision endpoints (Trust Head or Internal Auditor)
router.post("/:id/approve", authenticateToken, requireRole("Head", "auditor"), approveMRM);
router.post("/:id/request-changes", authenticateToken, requireRole("Head", "auditor"), requestChangesMRM);
router.post("/:id/reject", authenticateToken, requireRole("Head", "auditor"), rejectMRM);
router.post("/:id/resubmit", authenticateToken, requireRole("qm"), resubmitMRM);

// Email notification sharing endpoint (QMS Coordinator)
router.post("/:id/share-email", authenticateToken, requireRole("qm"), shareMeetingEmail);
router.post("/:id/share", authenticateToken, requireRole("qm"), shareMeetingEmail);

// Minutes of Meeting (MoM) file upload & download
router.post("/:id/upload-mom", authenticateToken, requireRole("qm"), upload.single("file"), uploadMoMFile);
router.post("/:id/mom", authenticateToken, requireRole("qm"), upload.single("file"), uploadMoMFile);
router.put("/:id/mom", authenticateToken, requireRole("qm"), upload.single("file"), uploadMoMFile);
router.get("/:id/mom-download", authenticateToken, downloadMoMFile);

// Utility endpoints
router.post("/:id/schedule", authenticateToken, requireRole("qm"), scheduleMRM);
router.put("/:id/schedule", authenticateToken, requireRole("qm"), scheduleMRM);
router.put("/:id", authenticateToken, requireRole("qm"), updateMRM);
router.post("/:id/acknowledge", authenticateToken, acknowledgeMRM);
router.post("/:id/archive", authenticateToken, requireRole("qm"), archiveMRM);
router.delete("/:id", authenticateToken, requireRole("qm"), deleteMRM);

export default router;
