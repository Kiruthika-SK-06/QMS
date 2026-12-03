import mongoose from "mongoose";
import fs from "fs";
import path from "path";
import { Document } from "../models/Document.js";
import { broadcastRealtimeEvent } from "../utils/realtime.js";
import { recordActivity } from "../config/storageEngine.js";
import { persistNotification } from "../utils/persistNotification.js";
import { requireDbConnection } from "../config/db.js";
import { generateDocumentId, advanceCounterAboveExplicitId, isDuplicateKeyError } from "../utils/idGenerator.js";
import { resolveTransitionConflict } from "../utils/workflowTransitions.js";

const VALID_DOCUMENT_STATUSES = [
  "Draft",
  "Under Review",
  "Changes Requested",
  "Approved",
  "Rejected",
  "Current",
  "Active",
  "Obsolete"
];

const DOCUMENT_ALLOWED_FROM = {
  Draft: ["Changes Requested", "Rejected"],
  "Under Review": ["Draft", "Changes Requested", "Rejected", "Approved", "Current", "Active"],
  "Changes Requested": ["Draft", "Under Review"],
  Approved: ["Draft", "Under Review", "Changes Requested"],
  Current: ["Draft", "Under Review", "Changes Requested"],
  Active: ["Draft", "Under Review", "Changes Requested"],
  Rejected: ["Draft", "Under Review", "Changes Requested"],
  Obsolete: ["Draft", "Under Review", "Changes Requested", "Approved", "Current", "Active", "Rejected"]
};

const logNotification = async (entry) => persistNotification(entry);

// GET /api/documents
export const getAllDocuments = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot fetch documents.")) return;

    const { search, type, status, process } = req.query;
    const filter = {};
    if (type && type !== "All") filter.type = { $regex: new RegExp(`^${type}$`, "i") };
    if (status && status !== "All") filter.status = { $regex: new RegExp(`^${status}$`, "i") };
    if (process && process !== "All") filter.process = { $regex: new RegExp(`^${process}$`, "i") };
    if (search) {
      const q = search.trim();
      filter.$or = [
        { name: { $regex: q, $options: "i" } },
        { title: { $regex: q, $options: "i" } },
        { id: { $regex: q, $options: "i" } },
        { process: { $regex: q, $options: "i" } },
        { owner: { $regex: q, $options: "i" } }
      ];
    }

    const documents = await Document.find(filter).sort({ updatedAt: -1 }).lean();
    res.json({
      success: true,
      count: documents.length,
      documents
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/documents/:id
export const getDocumentById = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot fetch document.")) return;

    const doc = await Document.findOne({ id: req.params.id }).lean();
    if (!doc) {
      return res.status(404).json({ success: false, message: "Document not found in database" });
    }

    res.json({ success: true, document: doc });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/documents (Create controlled document in database & log activity)
export const createDocument = async (req, res) => {
  try {
    const { id: requestedId, name, title, type, process, description, content, owner } = req.body;
    const docName = (name || title || "").trim();

    if (!docName || !process) {
      return res.status(400).json({
        success: false,
        message: "Document name/title and process are required"
      });
    }

    if (!requireDbConnection(res, "Database connection unavailable. Cannot create document.")) return;

    const explicitId = typeof requestedId === "string" ? requestedId.trim() : "";
    if (explicitId) {
      const existsInDb = await Document.exists({ id: explicitId });
      if (existsInDb) {
        return res.status(409).json({
          success: false,
          message: `Document with ID '${explicitId}' already exists.`
        });
      }
    }

    const authorName = req.user?.name || owner || "Course Coordinator";
    const dateStr = new Date().toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric"
    });

    const docId = explicitId || (await generateDocumentId());

    const newDocData = {
      id: docId,
      name: docName,
      title: docName,
      process,
      type: type || "Procedure",
      version: "1.0",
      currentVersion: "1.0",
      status: "Under Review",
      owner: authorName,
      updated: dateStr,
      updatedBy: authorName,
      description: description || "Controlled QMS quality management record.",
      content: content || "",
      versions: [
        {
          version: "1.0",
          date: dateStr,
          author: authorName,
          uploadedBy: authorName,
          status: "Current",
          notes: "Initial controlled release"
        }
      ]
    };

    const createdDoc = await Document.create(newDocData);
    if (explicitId) {
      await advanceCounterAboveExplicitId("DOC", explicitId, Document, { regex: /^DOC-(\d+)$/ });
    }
    const createdObj = createdDoc.toObject();

    await recordActivity({
      title: "Document Control",
      text: `Document '${docName}' (${docId}) created under process '${process}' by ${authorName}`,
      detail: `Version 1.0 initialized. Type: ${type || "Procedure"}`,
      actor: authorName,
      role: req.user?.role || "owner",
      tone: "blue"
    });

    await logNotification({
      title: `New Document Created: ${docName}`,
      text: `${authorName} created document '${docName}' (${docId}) for ${process}.`,
      targetRole: "qm"
    });

    broadcastRealtimeEvent("DOCUMENT_CREATED", { action: "CREATED", document: createdObj });

    res.status(201).json({
      success: true,
      message: "Document created and stored in database successfully",
      document: createdObj
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      return res.status(409).json({ success: false, message: "Document ID already exists." });
    }
    const code = error.statusCode || (error.name === "ValidationError" ? 400 : 500);
    res.status(code).json({ success: false, message: error.message });
  }
};

const removeUploadedFile = (file) => {
  if (file?.path && fs.existsSync(file.path)) {
    try {
      fs.unlinkSync(file.path);
    } catch {
      // Ignore cleanup errors
    }
  }
};

const MIME_BY_EXT = {
  ".pdf": "application/pdf",
  ".doc": "application/msword",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".xls": "application/vnd.ms-excel",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".ppt": "application/vnd.ms-powerpoint",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".txt": "text/plain; charset=utf-8",
  ".rtf": "application/rtf",
  ".csv": "text/csv; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg"
};

// POST /api/documents/upload (Upload controlled document with actual file)
export const uploadDocument = async (req, res) => {
  const file = req.file;
  try {
    if (!file) {
      return res.status(400).json({
        success: false,
        message: "A valid document file is required. Please select a file to upload."
      });
    }

    if (typeof file.size === "number" && file.size <= 0) {
      removeUploadedFile(file);
      return res.status(400).json({
        success: false,
        message: "Uploaded file is empty. Please select a non-empty document file."
      });
    }

    const { id: requestedId, name, title, type, process, description, owner } = req.body;
    const docName = (name || title || file.originalname.replace(/\.[^/.]+$/, "")).trim();

    if (!docName || !process) {
      removeUploadedFile(file);
      return res.status(400).json({
        success: false,
        message: "Document name/title and process are required"
      });
    }

    if (!requireDbConnection(res, "Database connection unavailable. Cannot upload document.")) {
      removeUploadedFile(file);
      return;
    }

    const explicitId = typeof requestedId === "string" ? requestedId.trim() : "";
    if (explicitId) {
      const existsInDb = await Document.exists({ id: explicitId });
      if (existsInDb) {
        removeUploadedFile(file);
        return res.status(409).json({
          success: false,
          message: `Document with ID '${explicitId}' already exists.`
        });
      }
    }

    const authorName = req.user?.name || owner || "Course Coordinator";
    const dateStr = new Date().toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric"
    });

    const docId = explicitId || (await generateDocumentId());
    const fileUrl = `/uploads/${file.filename}`;
    const fileSizeStr = `${(file.size / 1024).toFixed(1)} KB`;

    const newDocData = {
      id: docId,
      name: docName,
      title: docName,
      process,
      type: type || "Procedure",
      version: "1.0",
      currentVersion: "1.0",
      status: "Under Review",
      owner: authorName,
      updated: dateStr,
      updatedBy: authorName,
      description: description || `Uploaded controlled file: ${file.originalname}`,
      fileUrl,
      fileName: file.filename,
      originalName: file.originalname,
      fileSize: fileSizeStr,
      mimeType: file.mimetype,
      storagePath: file.path,
      versions: [
        {
          version: "1.0",
          date: dateStr,
          author: authorName,
          uploadedBy: authorName,
          status: "Current",
          notes: `Uploaded file ${file.originalname}`,
          fileUrl,
          fileName: file.filename,
          fileSize: fileSizeStr
        }
      ]
    };

    const createdDoc = await Document.create(newDocData);
    if (explicitId) {
      await advanceCounterAboveExplicitId("DOC", explicitId, Document, { regex: /^DOC-(\d+)$/ });
    }
    const createdObj = createdDoc.toObject();

    await recordActivity({
      title: "Document Control",
      text: `Controlled file '${docName}' (${docId}) uploaded by ${authorName}`,
      detail: `File: ${file.originalname} | Size: ${fileSizeStr}`,
      actor: authorName,
      role: req.user?.role || "owner",
      tone: "blue"
    });

    await logNotification({
      title: `Controlled File Uploaded: ${docName}`,
      text: `${authorName} uploaded '${file.originalname}' for ${process}.`,
      targetRole: "all"
    });

    broadcastRealtimeEvent("DOCUMENT_CREATED", { action: "UPLOADED", document: createdObj });

    return res.status(201).json({
      success: true,
      message: "Document and file uploaded and stored in database successfully",
      document: createdObj
    });
  } catch (error) {
    removeUploadedFile(file);
    console.error("uploadDocument error:", error);
    if (isDuplicateKeyError(error)) {
      return res.status(409).json({ success: false, message: "Document ID already exists." });
    }
    const code = error.statusCode || (error.name === "ValidationError" ? 400 : 500);
    return res.status(code).json({ success: false, message: error.message });
  }
};

// POST /api/documents/:id/versions (Create new version in database)
export const createNewVersion = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot create document version.")) return;

    const { notes } = req.body || {};
    const authorName = req.user?.name || "Course Coordinator";
    const dateStr = new Date().toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric"
    });

    const existingDoc = await Document.findOne({ id: req.params.id }).lean();
    if (!existingDoc) {
      return res.status(404).json({ success: false, message: "Document not found in database" });
    }

    if (existingDoc.status === "Obsolete") {
      return res.status(409).json({
        success: false,
        message: "Cannot create a new version of an Obsolete document.",
        currentStatus: existingDoc.status
      });
    }

    const currentVerNum = parseFloat(existingDoc.version || "1.0");
    const nextVer = (currentVerNum + 1.0).toFixed(1);

    const updatedVersions = (existingDoc.versions || []).map((v) => ({
      ...v,
      status: "Archived"
    }));

    updatedVersions.unshift({
      version: nextVer,
      date: dateStr,
      author: authorName,
      uploadedBy: authorName,
      status: "Current",
      notes: notes || `Version ${nextVer} revision submitted`
    });

    const updates = {
      version: nextVer,
      currentVersion: nextVer,
      updated: dateStr,
      updatedBy: authorName,
      status: "Under Review",
      versions: updatedVersions
    };

    const updatedDoc = await Document.findOneAndUpdate(
      {
        id: existingDoc.id,
        version: existingDoc.version,
        status: { $ne: "Obsolete" }
      },
      { $set: updates },
      { returnDocument: "after" }
    ).lean();
    if (!updatedDoc) {
      return resolveTransitionConflict(
        res,
        Document,
        req.params.id,
        "Document",
        (cur) =>
          `Document version conflict: current version is already v${cur.version} (${cur.status}). Please refresh before creating a new version.`
      );
    }

    await recordActivity({
      title: "Document Control",
      text: `New version v${nextVer} created for document '${updatedDoc.name}' (${updatedDoc.id}) by ${authorName}`,
      detail: `Revision notes: ${notes || "New controlled version"}`,
      actor: authorName,
      tone: "blue"
    });

    broadcastRealtimeEvent("DOCUMENT_UPDATED", { action: "VERSION_CREATED", document: updatedDoc });

    res.json({
      success: true,
      message: `Version v${nextVer} created and stored in database successfully`,
      document: updatedDoc
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/documents/:id/versions/upload (Upload new version file)
export const uploadDocumentVersion = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot upload document version.")) return;

    const file = req.file;
    const { notes } = req.body || {};
    const authorName = req.user?.name || "Course Coordinator";
    const dateStr = new Date().toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric"
    });

    const existingDoc = await Document.findOne({ id: req.params.id }).lean();
    if (!existingDoc) {
      return res.status(404).json({ success: false, message: "Document not found in database" });
    }

    if (existingDoc.status === "Obsolete") {
      return res.status(409).json({
        success: false,
        message: "Cannot upload a new version of an Obsolete document.",
        currentStatus: existingDoc.status
      });
    }

    const currentVerNum = parseFloat(existingDoc.version || "1.0");
    const nextVer = (currentVerNum + 1.0).toFixed(1);

    const fileUrl = file ? `/uploads/${file.filename}` : existingDoc.fileUrl;
    const fileSizeStr = file ? `${(file.size / 1024).toFixed(1)} KB` : existingDoc.fileSize;

    const updatedVersions = (existingDoc.versions || []).map((v) => ({
      ...v,
      status: "Archived"
    }));

    updatedVersions.unshift({
      version: nextVer,
      date: dateStr,
      author: authorName,
      uploadedBy: authorName,
      status: "Current",
      notes: notes || (file ? `Uploaded ${file.originalname}` : `Version ${nextVer} revision`),
      fileUrl,
      fileName: file ? file.filename : "",
      fileSize: fileSizeStr
    });

    const updates = {
      version: nextVer,
      currentVersion: nextVer,
      updated: dateStr,
      updatedBy: authorName,
      status: "Under Review",
      versions: updatedVersions
    };

    if (file) {
      updates.fileUrl = fileUrl;
      updates.fileName = file.filename;
      updates.originalName = file.originalname;
      updates.fileSize = fileSizeStr;
      updates.mimeType = file.mimetype;
      updates.storagePath = file.path;
    }

    const updatedDoc = await Document.findOneAndUpdate(
      {
        id: existingDoc.id,
        version: existingDoc.version,
        status: { $ne: "Obsolete" }
      },
      { $set: updates },
      { returnDocument: "after" }
    ).lean();
    if (!updatedDoc) {
      return resolveTransitionConflict(
        res,
        Document,
        req.params.id,
        "Document",
        (cur) =>
          `Document version conflict: current version is already v${cur.version} (${cur.status}). Please refresh before uploading a new version.`
      );
    }

    await recordActivity({
      title: "Document Control",
      text: `New version file v${nextVer} uploaded for document '${updatedDoc.name}' (${updatedDoc.id}) by ${authorName}`,
      detail: `File: ${file ? file.originalname : "Digital version"} | File size: ${fileSizeStr}`,
      actor: authorName,
      tone: "blue"
    });

    broadcastRealtimeEvent("DOCUMENT_UPDATED", { action: "VERSION_UPLOADED", document: updatedDoc });

    return res.json({
      success: true,
      message: `Version v${nextVer} uploaded and stored in database successfully`,
      document: updatedDoc
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

// PATCH /api/documents/:id/status (Review approval, changes requested, rejection)
export const updateDocumentStatus = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot update document status.")) return;

    const { status, comments, expectedStatus } = req.body;
    if (!status || !VALID_DOCUMENT_STATUSES.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid document status '${status}'. Allowed: ${VALID_DOCUMENT_STATUSES.join(", ")}`
      });
    }

    const allowedFrom = DOCUMENT_ALLOWED_FROM[status] || [];
    if (expectedStatus && !allowedFrom.includes(expectedStatus)) {
      return res.status(409).json({
        success: false,
        message: `Invalid document status transition from '${expectedStatus}' to '${status}'.`
      });
    }

    const reviewerName = req.user?.name || "QM Group";
    const dateStr = new Date().toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric"
    });

    const updates = {
      status,
      updated: dateStr,
      updatedBy: reviewerName
    };
    if (comments) updates.reviewComments = comments;

    const filter = {
      id: req.params.id,
      status: expectedStatus ? expectedStatus : { $in: allowedFrom }
    };

    const updatedDoc = await Document.findOneAndUpdate(
      filter,
      { $set: updates },
      { returnDocument: "after" }
    ).lean();

    if (!updatedDoc) {
      return resolveTransitionConflict(
        res,
        Document,
        req.params.id,
        "Document",
        (cur) =>
          cur.status === status
            ? `Document is already marked as '${status}'. Duplicate status transition rejected.`
            : `Cannot transition document status from '${cur.status}' to '${status}'.`
      );
    }

    await recordActivity({
      title: "Document Control",
      text: `Document '${updatedDoc.name}' (${updatedDoc.id}) marked as '${status}' by ${reviewerName}`,
      detail: comments ? `Reviewer Comments: ${comments}` : `Document status moved to ${status}`,
      actor: reviewerName,
      role: req.user?.role || "qm",
      tone: status === "Approved" ? "green" : status === "Changes Requested" ? "amber" : "blue"
    });

    await logNotification({
      title: `Document ${status}: ${updatedDoc.name}`,
      text: comments ? `${comments}` : `Document status updated to ${status} by ${reviewerName}.`,
      targetRole: "all"
    });

    broadcastRealtimeEvent("DOCUMENT_UPDATED", { action: "STATUS_UPDATED", document: updatedDoc });

    res.json({
      success: true,
      message: `Document status updated to ${status} in database successfully`,
      document: updatedDoc
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/documents/:id/download (Retrieve actual uploaded file from storage)
export const downloadDocument = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot download document.")) return;

    const doc = await Document.findOne({ id: req.params.id }).lean();
    if (!doc) {
      return res.status(404).json({ success: false, message: "Document not found in database" });
    }

    // Serve the actual uploaded file from storage; never return a dummy/synthetic preview
    const hasStoredFile = Boolean(doc.storagePath && fs.existsSync(doc.storagePath));
    if (!hasStoredFile) {
      return res.status(404).json({
        success: false,
        code: "FILE_NOT_FOUND",
        message: "The uploaded file for this document is missing or no longer accessible in storage."
      });
    }

    const downloadFilename = doc.originalName || doc.fileName || `${doc.id}_document${path.extname(doc.storagePath)}`;
    const inlineRequested = req.query?.inline === "true" || req.query?.mode === "view";

    if (inlineRequested) {
      const ext = path.extname(doc.storagePath || downloadFilename).toLowerCase();
      const resolvedMime = doc.mimeType || MIME_BY_EXT[ext] || "application/octet-stream";
      const safeName = downloadFilename.replace(/["\r\n]/g, "_");
      res.setHeader("Content-Type", resolvedMime);
      res.setHeader("Content-Disposition", `inline; filename="${safeName}"`);
      return res.sendFile(path.resolve(doc.storagePath));
    }

    return res.download(doc.storagePath, downloadFilename);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// PUT or PATCH /api/documents/:id (Edit document metadata in database)
export const updateDocument = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot update document.")) return;

    const { name, process, type, description, content, status } = req.body || {};
    if (status !== undefined && !VALID_DOCUMENT_STATUSES.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid document status '${status}'. Allowed: ${VALID_DOCUMENT_STATUSES.join(", ")}`
      });
    }

    const editorName = req.user?.name || "QM Group";
    const dateStr = new Date().toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric"
    });

    const updates = {
      updated: dateStr,
      updatedBy: editorName
    };
    if (name !== undefined) {
      updates.name = name.trim();
      updates.title = name.trim();
    }
    if (process !== undefined) updates.process = process.trim();
    if (type !== undefined) updates.type = type.trim();
    if (description !== undefined) updates.description = description.trim();
    if (content !== undefined) updates.content = content;
    if (status !== undefined) updates.status = status;

    const filter = { id: req.params.id };
    if (status !== undefined) {
      filter.status = { $in: [status, ...(DOCUMENT_ALLOWED_FROM[status] || [])] };
    }

    const updatedDoc = await Document.findOneAndUpdate(
      filter,
      { $set: updates },
      { returnDocument: "after" }
    ).lean();

    if (!updatedDoc) {
      return resolveTransitionConflict(
        res,
        Document,
        req.params.id,
        "Document",
        (cur) => `Cannot transition document status from '${cur.status}' to '${status}'.`
      );
    }

    await recordActivity({
      title: "Document Control",
      text: `Document '${updatedDoc.name}' (${updatedDoc.id}) updated by ${editorName}`,
      detail: `Modified fields: ${Object.keys(updates).join(", ")}`,
      actor: editorName,
      tone: "blue"
    });

    broadcastRealtimeEvent("DOCUMENT_UPDATED", { action: "UPDATED", document: updatedDoc });

    res.json({
      success: true,
      message: "Document updated in database successfully",
      document: updatedDoc
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// DELETE /api/documents/:id
export const deleteDocument = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot delete document.")) return;

    const userName = req.user?.name || "Admin";
    const idQuery = mongoose.isValidObjectId(req.params.id)
      ? { $or: [{ id: req.params.id }, { _id: req.params.id }] }
      : { id: req.params.id };
    const deletedDoc = await Document.findOneAndDelete(idQuery).lean();
    if (!deletedDoc) {
      return res.status(404).json({ success: false, message: "Document not found in database" });
    }

    if (deletedDoc.storagePath && fs.existsSync(deletedDoc.storagePath)) {
      try { fs.unlinkSync(deletedDoc.storagePath); } catch (e) { }
    }

    await recordActivity({
      title: "Document Control",
      text: `Document '${deletedDoc.name}' (${deletedDoc.id}) deleted by ${userName}`,
      actor: userName,
      tone: "red"
    });

    broadcastRealtimeEvent("DOCUMENT_DELETED", { action: "DELETED", id: req.params.id });

    res.json({
      success: true,
      message: "Document deleted from database successfully",
      document: deletedDoc
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export default {
  getAllDocuments,
  getDocumentById,
  createDocument,
  uploadDocument,
  createNewVersion,
  uploadDocumentVersion,
  updateDocumentStatus,
  downloadDocument,
  updateDocument,
  deleteDocument
};
