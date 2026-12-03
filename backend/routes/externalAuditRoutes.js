import express from "express";
import {
  getAllExternalAudits,
  syncExternalAudits,
  logIncomingExternalAuditSchedule,
  shareExternalAuditSchedule,
  uploadExternalAuditNCDocs,
  downloadExternalAuditNCDoc,
  closeCourseCoordinatorNC,
  closeExternalAuditProcess
} from "../controllers/externalAuditController.js";
import { authenticateToken, requireRole } from "../middleware/authMiddleware.js";
import { upload } from "../utils/upload.js";

const router = express.Router();

const handleNcFileUpload = (req, res, next) => {
  upload.single("file")(req, res, (err) => {
    if (err) {
      return res.status(err.statusCode || 400).json({
        success: false,
        message: err.message || "Invalid NC document upload."
      });
    }
    next();
  });
};

router.get("/", authenticateToken, getAllExternalAudits);
router.get("/:id/download-nc", authenticateToken, downloadExternalAuditNCDoc);
router.post("/sync", authenticateToken, syncExternalAudits);
router.post("/", authenticateToken, requireRole("qm"), logIncomingExternalAuditSchedule);
router.post("/:id/share-schedule", authenticateToken, requireRole("qm"), shareExternalAuditSchedule);
router.post("/:id/upload-nc", authenticateToken, requireRole("qm"), handleNcFileUpload, uploadExternalAuditNCDocs);
router.post("/:id/close-nc", authenticateToken, requireRole("owner"), closeCourseCoordinatorNC);
router.post("/:id/resolve-nc", authenticateToken, requireRole("owner"), closeCourseCoordinatorNC);
router.post("/:id/close", authenticateToken, requireRole("qm"), closeExternalAuditProcess);

export default router;
