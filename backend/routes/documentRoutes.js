import express from "express";
import {
  getAllDocuments,
  getDocumentById,
  createDocument,
  uploadDocument,
  createNewVersion,
  uploadDocumentVersion,
  updateDocumentStatus,
  downloadDocument,
  deleteDocument,
  updateDocument
} from "../controllers/documentController.js";
import { authenticateToken, requireRole } from "../middleware/authMiddleware.js";
import { upload } from "../utils/upload.js";

const router = express.Router();

const handleSingleUpload = (req, res, next) => {
  upload.single("file")(req, res, (err) => {
    if (err) {
      return res.status(err.statusCode || 400).json({
        success: false,
        message: err.message || "Invalid file upload."
      });
    }
    next();
  });
};

// Authenticated read routes
router.get("/", authenticateToken, getAllDocuments);
router.get("/:id", authenticateToken, getDocumentById);
router.get("/:id/download", authenticateToken, downloadDocument);

// Creation and upload routes (Course Coordinator or QMS Coordinator)
router.post("/", authenticateToken, requireRole("qm", "owner"), createDocument);
router.post("/upload", authenticateToken, requireRole("qm", "owner"), handleSingleUpload, uploadDocument);

// Versioning routes (Course Coordinator or QMS Coordinator)
router.post("/:id/versions", authenticateToken, requireRole("qm", "owner"), createNewVersion);
router.post("/:id/versions/upload", authenticateToken, requireRole("qm", "owner"), handleSingleUpload, uploadDocumentVersion);

// Update, status approval, and administrative delete
router.patch("/:id/status", authenticateToken, requireRole("qm", "Head"), updateDocumentStatus);
router.put("/:id", authenticateToken, requireRole("qm", "owner"), updateDocument);
router.patch("/:id", authenticateToken, requireRole("qm", "owner"), updateDocument);
router.delete("/:id", authenticateToken, requireRole("qm"), deleteDocument);

export default router;
