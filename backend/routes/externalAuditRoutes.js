import express from "express";
import {
  getAllExternalAudits,
  syncExternalAudits,
  logIncomingExternalAuditSchedule,
  shareExternalAuditSchedule,
  uploadExternalAuditNCDocs,
  closeCourseCoordinatorNC,
  closeExternalAuditProcess
} from "../controllers/externalAuditController.js";
import { authenticateToken, requireRole } from "../middleware/authMiddleware.js";
import { upload } from "../utils/upload.js";

const router = express.Router();

router.get("/", authenticateToken, getAllExternalAudits);
router.post("/sync", authenticateToken, syncExternalAudits);
router.post("/", authenticateToken, requireRole("qm"), logIncomingExternalAuditSchedule);
router.post("/:id/share-schedule", authenticateToken, requireRole("qm"), shareExternalAuditSchedule);
router.post("/:id/upload-nc", authenticateToken, requireRole("qm"), upload.single("file"), uploadExternalAuditNCDocs);
router.post("/:id/close-nc", authenticateToken, requireRole("owner"), closeCourseCoordinatorNC);
router.post("/:id/resolve-nc", authenticateToken, requireRole("owner"), closeCourseCoordinatorNC);
router.post("/:id/close", authenticateToken, requireRole("qm"), closeExternalAuditProcess);

export default router;
