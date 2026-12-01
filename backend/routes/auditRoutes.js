import express from "express";
import {
  getAllAudits,
  getAuditById,
  createAudit,
  syncAudits,
  shareSchedule,
  confirmSchedule,
  submitNoticingSheet,
  shareNCDocs,
  auditeeClose,
  finalCloseAudit,
  downloadAuditDoc
} from "../controllers/auditController.js";
import { authenticateToken, requireRole } from "../middleware/authMiddleware.js";

const router = express.Router();

router.get("/", authenticateToken, getAllAudits);
router.post("/sync", authenticateToken, syncAudits);
router.get("/:id", authenticateToken, getAuditById);
router.post("/", authenticateToken, requireRole("qm"), createAudit);

// Stage 1 -> 2: QMS Coordinator Share Schedule Docs
router.post("/:id/share-schedule", authenticateToken, requireRole("qm"), shareSchedule);

// Stage 2: Trust Head Confirm Schedule
router.post("/:id/confirm-schedule", authenticateToken, requireRole("Head"), confirmSchedule);

// Stage 3: Internal Auditor Submit Noticing Sheet to QMS Coordinator
router.post("/:id/noticing-sheet", authenticateToken, requireRole("auditor"), submitNoticingSheet);

// Stage 4: QMS Coordinator Review & Share NC Docs to Auditor & Auditee
router.post("/:id/share-nc-docs", authenticateToken, requireRole("qm"), shareNCDocs);

// Stage 5: Course Coordinator (Auditee) Close NC with Corrective Action & Evidence
router.post("/:id/auditee-close", authenticateToken, requireRole("owner"), auditeeClose);

// Stage 6: QMS Coordinator Final Close Entire Process
router.post("/:id/final-close", authenticateToken, requireRole("qm"), finalCloseAudit);

// Download Audit Documents / Certificate
router.get("/:id/download/:type?", authenticateToken, downloadAuditDoc);

export default router;
