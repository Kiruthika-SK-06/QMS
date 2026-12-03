import jwt from "jsonwebtoken";
import fs from "fs";
import path from "path";
import { ExternalAudit } from "../models/ExternalAudit.js";
import { broadcastRealtimeEvent } from "../utils/realtime.js";
import { persistNotification } from "../utils/persistNotification.js";
import { recordActivity } from "../config/storageEngine.js";
import { normalizeUserCreatedRecord } from "../utils/schemaHelpers.js";
import { requireDbConnection } from "../config/db.js";
import {
  generateExternalAuditId,
  advanceCounterAboveExplicitId,
  isDuplicateKeyError
} from "../utils/idGenerator.js";
import { getJwtSecret } from "../config/jwt.js";
import { resolveTransitionConflict } from "../utils/workflowTransitions.js";

const reconcileAuditFields = (audit) => {
  if (!audit) return audit;
  if (audit.ncDocument && !audit.ncPackage) audit.ncPackage = audit.ncDocument;
  if (audit.ncPackage && !audit.ncDocument) audit.ncDocument = audit.ncPackage;
  if (audit.ncClosure && !audit.coordinatorResolution) audit.coordinatorResolution = audit.ncClosure;
  if (audit.coordinatorResolution && !audit.ncClosure) audit.ncClosure = audit.coordinatorResolution;
  if (audit.externalAuditorApproval && !audit.auditorDecision) audit.auditorDecision = audit.externalAuditorApproval;
  if (audit.auditorDecision && !audit.externalAuditorApproval) audit.externalAuditorApproval = audit.auditorDecision;
  return normalizeUserCreatedRecord(audit);
};

const notifyChange = (action, audit) => {
  try {
    broadcastRealtimeEvent("EXTERNAL_AUDIT_UPDATED", { action, audit });
  } catch (err) {
    console.error("Real-time External Audit broadcast error:", err);
  }
};

const formatNow = () =>
  new Date().toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });

// Authoritative lookup strictly from MongoDB
export const findAudit = async (id) => {
  const doc = await ExternalAudit.findOne({ id }).lean();
  return doc ? reconcileAuditFields(doc) : null;
};

// Deterministic sort: New external audits first, dummy ones below
export const sortExternalAuditsList = (list) => {
  if (!Array.isArray(list)) return [];
  const dummyIds = new Set(["EA-2026-001", "EA-2026-002", "EA-2026-003", "EA-2026-004", "EA-2026-005"]);

  return [...list].sort((a, b) => {
    const aIsNew = a.isUserCreated === true || a.isNew === true || (!dummyIds.has(a.id) && !a.id?.endsWith("-001") && !a.id?.endsWith("-002") && !a.id?.endsWith("-003") && !a.id?.endsWith("-004") && !a.id?.endsWith("-005"));
    const bIsNew = b.isUserCreated === true || b.isNew === true || (!dummyIds.has(b.id) && !b.id?.endsWith("-001") && !b.id?.endsWith("-002") && !b.id?.endsWith("-003") && !b.id?.endsWith("-004") && !b.id?.endsWith("-005"));

    if (aIsNew && !bIsNew) return -1;
    if (!aIsNew && bIsNew) return 1;

    if (aIsNew && bIsNew) {
      const aTime = a.createdAt || 0;
      const bTime = b.createdAt || 0;
      if (bTime !== aTime) return bTime - aTime;
      return (b.id || "").localeCompare(a.id || "");
    }

    return (a.id || "").localeCompare(b.id || "");
  });
};

// GET /api/external-audit
export const getAllExternalAudits = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot fetch external audits.")) return;

    const { status, stage } = req.query;
    let userRole = req.user?.role;

    if (!userRole && req.headers?.["authorization"]?.startsWith("Bearer ")) {
      try {
        const token = req.headers["authorization"].split(" ")[1];
        const decoded = jwt.verify(token, getJwtSecret());
        if (decoded) userRole = decoded.role;
      } catch { }
    }
    userRole = (userRole || "").toLowerCase();

    const dbAudits = await ExternalAudit.find({}).lean();
    let list = dbAudits.map((a) => reconcileAuditFields({ ...a }));

    if (userRole === "owner" || userRole === "head" || userRole === "auditor") {
      list = list.filter((a) => a.stage >= 2);
    }

    if (userRole === "auditor" || userRole === "head") {
      list = list.map((a) => {
        if (a.ncDocument) {
          return {
            ...a,
            ncDocument: {
              ...a.ncDocument,
              isRestrictedForRole: true
            }
          };
        }
        return a;
      });
    }

    if (status) {
      list = list.filter((a) => (a.status || "").toLowerCase() === status.toLowerCase());
    }
    if (stage) {
      list = list.filter((a) => String(a.stage) === String(stage));
    }

    const sorted = sortExternalAuditsList(list);
    res.json({ success: true, count: sorted.length, data: sorted });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/external-audit/sync - Non-destructive compatibility endpoint (MongoDB remains authoritative)
export const syncExternalAudits = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot synchronize external audits.")) return;

    const dbAudits = await ExternalAudit.find({}).lean();
    const sorted = sortExternalAuditsList(dbAudits.map((a) => reconcileAuditFields({ ...a })));
    res.json({ success: true, count: sorted.length, data: sorted });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/external-audit - Step 1: QMS Coordinator logs incoming External Audit schedule email
export const logIncomingExternalAuditSchedule = async (req, res) => {
  try {
    const {
      id,
      title,
      scope,
      externalAgency,
      leadAuditor,
      targetPeriod,
      scheduledDate,
      scheduledTime,
      venue,
      department,
      process,
      incomingScheduleEmail
    } = req.body;

    if (!title || !title.trim() || !scheduledDate) {
      return res.status(400).json({
        success: false,
        message: "External Audit title and scheduled date are required."
      });
    }

    if (!requireDbConnection(res, "Database connection unavailable. Cannot create external audit.")) return;

    const year = new Date().getFullYear();
    const explicitId = typeof id === "string" ? id.trim() : "";
    if (explicitId) {
      const existsInDb = await ExternalAudit.exists({ id: explicitId });
      if (existsInDb) {
        return res.status(409).json({
          success: false,
          message: `External Audit with ID '${explicitId}' already exists.`
        });
      }
    }

    const auditId = explicitId || (await generateExternalAuditId(year));
    const auditorName = leadAuditor?.name || "Dr. Robert Vance";
    const agencyName = externalAgency || "TÜV SÜD South Asia Certification Body";
    const now = formatNow();
    const userCreatedFlag =
      typeof req.body.isUserCreated === "boolean"
        ? req.body.isUserCreated
        : typeof req.body.isNew === "boolean"
          ? Boolean(req.body.isNew)
          : true;

    const newAudit = {
      id: auditId,
      isUserCreated: userCreatedFlag,
      isNew: userCreatedFlag,
      createdAt: req.body.createdAt || Date.now(),
      title: title.trim(),
      scope: scope || "Annual ISO 9001:2015 Surveillance Audit covering academic delivery, laboratory procedures, and quality standard conformity.",
      externalAgency: agencyName,
      leadAuditor: {
        name: auditorName,
        title: leadAuditor?.title || "Lead External Auditor (ISO 9001:2015)",
        agency: agencyName,
        email: leadAuditor?.email || "lead.auditor@tuvsud.com",
        phone: leadAuditor?.phone || "+91 98230 45678"
      },
      targetPeriod: targetPeriod || "December 2026",
      scheduledDate,
      scheduledTime: scheduledTime || "09:30 AM",
      venue: venue || "Main Boardroom / Campus In-Person Audit",
      department: department || "Quality Assurance & Compliance",
      process: process || "All Processes (Comprehensive Academic Quality Review)",
      stage: 1,
      status: "Audit Schedule Received (via Email)",

      incomingScheduleEmail: {
        received: true,
        receivedAt: now,
        from: incomingScheduleEmail?.from || `${auditorName} <${leadAuditor?.email || "lead.auditor@tuvsud.com"}>`,
        to: "QMS Coordinator <qm@cdac.in>",
        subject: incomingScheduleEmail?.subject || `Official Notice: ISO 9001:2015 External Audit Schedule (${auditId})`,
        bodyHtml: incomingScheduleEmail?.bodyHtml || `<p>Dear QMS Coordinator,</p><p>This email confirms that the ISO 9001:2015 External Audit has been scheduled for <strong>${scheduledDate} at ${scheduledTime || "09:30 AM"}</strong>.</p><p>The External Auditor will arrive on campus in person to conduct the audit.</p><p>Warm regards,<br/><strong>${auditorName}</strong> (${agencyName})</p>`,
        attachments: incomingScheduleEmail?.attachments || [
          {
            fileName: incomingScheduleEmail?.fileName || `ISO_9001_External_Audit_Plan_${auditId}.pdf`,
            fileSize: "1.8 MB",
            fileType: "application/pdf"
          }
        ]
      },

      shareWithStakeholders: null,
      ncDocument: null,
      ncClosure: null,
      externalAuditorApproval: null,
      qmsClosure: null,

      timeline: [
        {
          action: "Audit Schedule Received via Email",
          actor: `${auditorName} (External Auditor - ${agencyName})`,
          timestamp: now,
          details: `External audit schedule received via email by QMS Coordinator. Scheduled for ${scheduledDate} at ${scheduledTime || "09:30 AM"}.`
        }
      ]
    };

    const { isNew: _ignoreIsNew, ...extToCreate } = newAudit;
    const createdDoc = await ExternalAudit.create(extToCreate);
    if (explicitId) {
      await advanceCounterAboveExplicitId(`EA-${year}`, explicitId, ExternalAudit, {
        regex: new RegExp(`^EA-${year}-(\\d+)$`)
      });
    }
    const createdRecord = reconcileAuditFields(createdDoc.toObject());

    await persistNotification({
      title: "New External Audit Email Received",
      text: `Lead Auditor ${auditorName} sent schedule for "${newAudit.title}" on ${scheduledDate}. Ready to share to Course Coordinators, Trust Head, and Internal Auditor.`,
      targetRole: "qm"
    });

    await recordActivity({
      title: "External Audit Email Received",
      detail: newAudit.title,
      text: `External Auditor schedule received from ${auditorName} for ${scheduledDate}.`,
      actor: auditorName,
      tone: "blue"
    });

    notifyChange("EXTERNAL_AUDIT_LOGGED", createdRecord);

    res.status(201).json({
      success: true,
      message: "Incoming External Audit schedule logged successfully",
      data: createdRecord
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      return res.status(409).json({ success: false, message: "External Audit ID already exists." });
    }
    const code = error.statusCode || (error.name === "ValidationError" ? 400 : 500);
    res.status(code).json({ success: false, message: error.message });
  }
};

// POST /api/external-audit/:id/share-schedule - Step 2: QMS Coordinator shares to Course Coordinators, Trust Head, and Internal Auditor
export const shareExternalAuditSchedule = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot share external audit schedule.")) return;

    if (req.user?.role !== "qm") {
      return res.status(403).json({
        success: false,
        message: "Unauthorized: Only QMS Coordinator can share external audit schedule."
      });
    }

    const existing = await ExternalAudit.findOne({ id: req.params.id }).lean();
    if (!existing) {
      return res.status(404).json({ success: false, message: "External Audit not found" });
    }

    if (existing.stage !== 1) {
      return res.status(409).json({
        success: false,
        message: `Audit schedule cannot be shared from stage ${existing.stage} (${existing.status}).`,
        currentStatus: existing.status,
        currentStage: existing.stage
      });
    }

    const { noticeSubject, noticeMessage } = req.body || {};
    const now = formatNow();

    const shareWithStakeholders = {
      shared: true,
      sharedAt: now,
      sharedBy: "QMS Coordinator",
      noticeSubject: noticeSubject || `External Audit Schedule Notice: ${existing.title} on ${existing.scheduledDate}`,
      noticeMessage: noticeMessage || `All Course Coordinators, Trust Head, and Internal Auditor: Please be informed that ${existing.externalAgency} has scheduled an ISO 9001:2015 External Audit on ${existing.scheduledDate} at ${existing.scheduledTime}. The auditor will visit the campus in person to audit the system.`,
      recipients: [
        { role: "Trust Head", name: "Trust Head", email: "head@cdac.in" },
        { role: "Course Coordinator", name: "Course Coordinator", email: "coordinator@cdac.in" },
        { role: "Course Coordinator", name: "Course Coordinator (AI)", email: "coordinator.ai@cdac.in" },
        { role: "Course Coordinator", name: "Course Coordinator (Cyber Security)", email: "coordinator.cyber@cdac.in" },
        { role: "Internal Auditor", name: "Internal Auditor", email: "auditor@cdac.in" }
      ]
    };

    const timelineEntry = {
      action: "Schedule & Meeting Details Shared to All Stakeholders",
      actor: "QMS Coordinator",
      timestamp: now,
      details: `Dispatched received email & meeting schedule to all Course Coordinators, Trust Head Trust Head, and Internal Auditor Internal Auditor.`
    };

    const updatedDoc = await ExternalAudit.findOneAndUpdate(
      {
        id: existing.id,
        stage: 1,
        "shareWithStakeholders.shared": { $ne: true }
      },
      {
        $set: {
          stage: 2,
          status: "Schedule Shared (On-Site Audit Scheduled)",
          shareWithStakeholders
        },
        $push: { timeline: timelineEntry }
      },
      { returnDocument: "after" }
    ).lean();
    if (!updatedDoc) {
      return resolveTransitionConflict(
        res,
        ExternalAudit,
        req.params.id,
        "External Audit",
        (cur) => `Audit schedule has already been shared or advanced (stage ${cur.stage}, status: ${cur.status}).`
      );
    }

    const audit = reconcileAuditFields(updatedDoc);

    for (const r of ["Head", "owner", "auditor"]) {
      await persistNotification({
        title: "Official External Audit Scheduled",
        text: `QMS Coordinator shared External Audit details for "${audit.title}" on ${audit.scheduledDate} at ${audit.scheduledTime}. Auditor will visit the campus in person.`,
        targetRole: r
      });
    }

    await recordActivity({
      title: "External Audit Schedule Dispatched",
      detail: audit.title,
      text: `External audit meeting schedule shared to all Course Coordinators, Trust Head, and Internal Auditor.`,
      actor: "QMS Coordinator",
      tone: "purple"
    });

    notifyChange("EXTERNAL_AUDIT_SHARED", audit);

    res.json({
      success: true,
      message: "External Audit schedule successfully shared to Course Coordinators, Trust Head, and Internal Auditor",
      data: audit
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/external-audit/:id/upload-nc - Step 3: QMS Coordinator uploads scanned copy of paper NC doc and shares to Course Coordinators ONLY
export const uploadExternalAuditNCDocs = async (req, res) => {
  const uploadedFile = req.file;
  const cleanupFile = () => {
    if (uploadedFile?.path && fs.existsSync(uploadedFile.path)) {
      try {
        fs.unlinkSync(uploadedFile.path);
      } catch {}
    }
  };

  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot upload external audit NC docs.")) {
      cleanupFile();
      return;
    }

    if (req.user?.role !== "qm") {
      cleanupFile();
      return res.status(403).json({
        success: false,
        message: "Unauthorized: Only QMS Coordinator can upload external audit NC documents."
      });
    }

    const isMultipart = (req.headers["content-type"] || "").includes("multipart/form-data");
    if (isMultipart && !uploadedFile) {
      return res.status(400).json({
        success: false,
        message: "Please select a valid NC document file to upload."
      });
    }

    const existing = await ExternalAudit.findOne({ id: req.params.id }).lean();
    if (!existing) {
      cleanupFile();
      return res.status(404).json({ success: false, message: "External Audit not found" });
    }

    if (existing.stage !== 2) {
      cleanupFile();
      return res.status(409).json({
        success: false,
        message: existing.stage < 2
          ? "Previous step required: External audit schedule must be shared to stakeholders before uploading NC documents."
          : `NC document has already been uploaded or audit is past stage 2 (current stage ${existing.stage}, status: ${existing.status}).`,
        currentStatus: existing.status,
        currentStage: existing.stage
      });
    }

    const body = req.body || {};
    let parsedFindings = body.findings;
    if (typeof parsedFindings === "string") {
      try {
        parsedFindings = JSON.parse(parsedFindings);
      } catch {
        parsedFindings = [];
      }
    }
    const { fileName, fileSize, summary, targetClosureDate } = body;
    const now = formatNow();

    const storedOriginalName = uploadedFile?.originalname || fileName || `${existing.id}_Scanned_Paper_NC_Report.pdf`;
    const storedFileSize = uploadedFile
      ? `${(uploadedFile.size / 1024).toFixed(1)} KB`
      : fileSize || "2.1 MB";

    const ncDocument = {
      receivedFromExternalAuditorInPerson: true,
      receivedAtOffice: now,
      isScannedPaperCopy: true,
      uploadedAt: now,
      uploadedBy: req.user?.name || "QMS Coordinator",
      sharedWithCourseCoordinatorsOnly: true,
      fileName: uploadedFile?.filename || storedOriginalName,
      originalName: storedOriginalName,
      fileSize: storedFileSize,
      mimeType: uploadedFile?.mimetype || "application/pdf",
      fileType: uploadedFile?.mimetype || "application/pdf",
      storagePath: uploadedFile?.path || "",
      fileUrl: uploadedFile ? `/uploads/${uploadedFile.filename}` : "",
      summary: summary || "Scanned non-conformance paper report uploaded by QMS Coordinator.",
      targetClosureDate: targetClosureDate || "",
      findings: Array.isArray(parsedFindings) && parsedFindings.length > 0 ? parsedFindings : [
        {
          id: `NC-EXT-${Date.now().toString().slice(-2)}`,
          type: "Minor Non-Conformance",
          clause: "ISO 9001:2015",
          description: summary || "External audit non-conformance record.",
          assignedTo: "Course Coordinator",
          deadline: targetClosureDate || "",
          status: "Pending Action"
        }
      ]
    };

    const timelineEntry = {
      action: "On-Site Audit Conducted & Scanned Paper NC Uploaded",
      actor: "QMS Coordinator",
      timestamp: now,
      details: `Scanned NC document (${ncDocument.originalName}) uploaded and shared exclusively to Course Coordinators for resolution.`
    };

    const updatedDoc = await ExternalAudit.findOneAndUpdate(
      {
        id: existing.id,
        stage: 2,
        "shareWithStakeholders.shared": true,
        ncDocument: null
      },
      {
        $set: {
          stage: 3,
          status: "Scanned NC Doc Uploaded (Course Coord Only)",
          ncDocument,
          ncPackage: ncDocument
        },
        $push: { timeline: timelineEntry }
      },
      { returnDocument: "after" }
    ).lean();
    if (!updatedDoc) {
      cleanupFile();
      return resolveTransitionConflict(
        res,
        ExternalAudit,
        req.params.id,
        "External Audit",
        (cur) => `Cannot upload NC documents in current state: stage ${cur.stage} (${cur.status}).`
      );
    }

    const audit = reconcileAuditFields(updatedDoc);

    await persistNotification({
      title: "Scanned External Audit NC Document Issued",
      text: `QMS Coordinator uploaded scanned NC document (${ncDocument.originalName}) for Course Coordinators only. Please download and close NC.`,
      targetRole: "owner"
    });

    await recordActivity({
      title: "Scanned NC Report Shared to Course Coordinators",
      detail: audit.title,
      text: `Scanned copy of paper NC doc (${ncDocument.originalName}) uploaded and shared exclusively to Course Coordinators for resolution.`,
      actor: "QMS Coordinator",
      tone: "amber"
    });

    notifyChange("EXTERNAL_AUDIT_NC_UPLOADED", audit);

    res.json({
      success: true,
      message: "Scanned copy of paper NC document uploaded and shared to Course Coordinators only",
      data: audit
    });
  } catch (error) {
    cleanupFile();
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/external-audit/:id/download-nc - Download ONLY the real uploaded NC file from storage
export const downloadExternalAuditNCDoc = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot download NC document.")) return;

    const audit = await ExternalAudit.findOne({ id: req.params.id }).lean();
    if (!audit) {
      return res.status(404).json({ success: false, message: "External Audit not found" });
    }

    const nc = audit.ncDocument || audit.ncPackage;
    const storagePath = nc?.storagePath;
    if (!storagePath || !fs.existsSync(storagePath)) {
      return res.status(404).json({
        success: false,
        code: "NC_FILE_NOT_FOUND",
        message: "The uploaded NC document file is missing or unavailable in storage."
      });
    }

    const downloadFilename = nc.originalName || nc.fileName || `${audit.id}_NC_Document${path.extname(storagePath)}`;
    return res.download(storagePath, downloadFilename);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/external-audit/:id/close-nc - Step 4: Course Coordinator downloads NC docs and closes NC resolution
export const closeCourseCoordinatorNC = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot close external audit NC.")) return;

    if (req.user?.role !== "owner") {
      return res.status(403).json({
        success: false,
        message: "Unauthorized: Only Course Coordinator can close external audit NC findings."
      });
    }

    const existing = await ExternalAudit.findOne({ id: req.params.id }).lean();
    if (!existing) {
      return res.status(404).json({ success: false, message: "External Audit not found" });
    }

    if (existing.stage !== 3 || !existing.ncDocument) {
      return res.status(409).json({
        success: false,
        message: existing.stage < 3 || !existing.ncDocument
          ? "Previous step required: Scanned NC document must be uploaded before Course Coordinator can close it."
          : `NC resolution has already been closed or audit is past stage 3 (current stage ${existing.stage}, status: ${existing.status}).`,
        currentStatus: existing.status,
        currentStage: existing.stage
      });
    }

    const { closedBy, remarks, actionPlan } = req.body || {};
    const now = formatNow();
    const actorName = closedBy || "Course Coordinator (Course Coordinator)";

    const updatedNcDoc = { ...existing.ncDocument };
    if (Array.isArray(updatedNcDoc.findings)) {
      updatedNcDoc.findings = updatedNcDoc.findings.map((f) => ({
        ...f,
        status: "Resolved",
        resolutionRemarks: remarks || "Corrective actions implemented and verified by Course Coordinator."
      }));
    }

    const ncClosure = {
      closed: true,
      closedAt: now,
      closedBy: actorName,
      remarks: remarks || "Scanned NC document reviewed and resolved. Digital lab register counter-signature protocol deployed.",
      actionPlan: actionPlan || "Root cause analysis completed. Standardized logging procedure established."
    };

    const timelineEntry = {
      action: "NC Document Downloaded & Closed by Course Coordinator",
      actor: actorName,
      timestamp: now,
      details: `Course Coordinator downloaded scanned NC report, completed corrective actions, and submitted resolution closure. Ready for External Auditor approval.`
    };

    const updatedDoc = await ExternalAudit.findOneAndUpdate(
      {
        id: existing.id,
        stage: 3,
        ncDocument: { $ne: null },
        "ncClosure.closed": { $ne: true }
      },
      {
        $set: {
          stage: 4,
          status: "NC Closed by Course Coordinator (Awaiting Auditor Approval)",
          ncDocument: updatedNcDoc,
          ncPackage: updatedNcDoc,
          ncClosure,
          coordinatorResolution: ncClosure
        },
        $push: { timeline: timelineEntry }
      },
      { returnDocument: "after" }
    ).lean();
    if (!updatedDoc) {
      return resolveTransitionConflict(
        res,
        ExternalAudit,
        req.params.id,
        "External Audit",
        (cur) => `Cannot close NC resolution in current state: stage ${cur.stage} (${cur.status}).`
      );
    }

    const audit = reconcileAuditFields(updatedDoc);

    await persistNotification({
      title: "Course Coordinator Closed NC Document",
      text: `${actorName} completed corrective actions and closed the NC document for "${audit.title}". External Auditor can now approve via email or direct office visit.`,
      targetRole: "qm"
    });

    await recordActivity({
      title: "NC Closed by Course Coordinator",
      detail: audit.title,
      text: `Course Coordinator downloaded scanned NC doc and submitted closure. Awaiting External Auditor approval.`,
      actor: actorName,
      tone: "blue"
    });

    notifyChange("EXTERNAL_AUDIT_NC_RESOLVED", audit);

    res.json({
      success: true,
      message: "NC document resolution successfully closed by Course Coordinator. Ready for External Auditor approval.",
      data: audit
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/external-audit/:id/close - Step 5: External Auditor approves (via email or direct office visit) & QMS Coordinator closes entire process
export const closeExternalAuditProcess = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot close external audit.")) return;

    if (req.user?.role !== "qm") {
      return res.status(403).json({
        success: false,
        message: "Unauthorized: Only QMS Coordinator can finalize and close external audit process."
      });
    }

    const existing = await ExternalAudit.findOne({ id: req.params.id }).lean();
    if (!existing) {
      return res.status(404).json({ success: false, message: "External Audit not found" });
    }

    if (existing.stage !== 4) {
      return res.status(409).json({
        success: false,
        message: existing.stage < 4
          ? "Previous step required: Course Coordinator must download and close the NC document resolution before the process can be closed."
          : `External Audit has already been certified and closed (current stage ${existing.stage}, status: ${existing.status}).`,
        currentStatus: existing.status,
        currentStage: existing.stage
      });
    }

    const { certificateNumber, recommendation, remarks, approvalDate, approvalMode, qmsRemarks } = req.body || {};
    const now = formatNow();
    const certNum = certificateNumber || `ISO9001-${(existing.externalAgency || "CERT").slice(0, 3).toUpperCase()}-${new Date().getFullYear()}-${String(Date.now()).slice(-4)}`;
    const mode = approvalMode || "Direct Office Visit (Auditor visited office in person)";

    const externalAuditorApproval = {
      approved: true,
      approvedAt: approvalDate || now,
      approvalMode: mode,
      decision: "Certified & Conformance Endorsed",
      certificateNumber: certNum,
      recommendation: recommendation || "Unconditional recommendation for issuance and continuation of ISO 9001:2015 Quality Management Certificate.",
      remarks: remarks || `External Auditor verified all corrective actions (communicated via ${mode}). Audit officially cleared with ISO 9001:2015 compliance endorsed.`,
      externalLetterFileName: `${existing.id}_ISO9001_Certification_Clearance.pdf`
    };

    const qmsClosure = {
      closed: true,
      closedAt: now,
      closedBy: "QMS Coordinator",
      remarks: qmsRemarks || `External Audit lifecycle completed and closed in full conformance with ISO 9001:2015 following auditor approval received via ${mode}.`
    };

    const timelineEntries = [
      {
        action: "Audit Approved by External Auditor",
        actor: `${existing.leadAuditor?.name || "Lead External Auditor"} (${existing.externalAgency})`,
        timestamp: approvalDate || now,
        details: `External Auditor communicated approval result (${mode}) and endorsed ISO 9001:2015 Certificate (${certNum}).`
      },
      {
        action: "External Audit Process Officially Closed",
        actor: "QMS Coordinator",
        timestamp: now,
        details: `Full process closed by QMS Coordinator. All previous stages validated. ISO 9001:2015 certification ratified for all divisions.`
      }
    ];

    const updatedDoc = await ExternalAudit.findOneAndUpdate(
      {
        id: existing.id,
        stage: 4,
        "ncClosure.closed": true,
        "qmsClosure.closed": { $ne: true }
      },
      {
        $set: {
          stage: 5,
          status: "Completed & Closed (ISO 9001 Certified)",
          externalAuditorApproval,
          auditorDecision: externalAuditorApproval,
          qmsClosure
        },
        $push: { timeline: { $each: timelineEntries } }
      },
      { returnDocument: "after" }
    ).lean();
    if (!updatedDoc) {
      return resolveTransitionConflict(
        res,
        ExternalAudit,
        req.params.id,
        "External Audit",
        (cur) => `Cannot finalize external audit in current state: stage ${cur.stage} (${cur.status}).`
      );
    }

    const audit = reconcileAuditFields(updatedDoc);

    for (const r of ["Head", "owner", "qm", "auditor"]) {
      await persistNotification({
        title: "External Audit Successfully Closed - ISO 9001 Certified!",
        text: `External Auditor approved "${audit.title}" (${mode}) with Certificate ${certNum}. The entire process is officially closed by QMS Coordinator.`,
        targetRole: r
      });
    }

    await recordActivity({
      title: "ISO 9001 External Audit Closed",
      detail: audit.title,
      text: `External audit approved by External Auditor (${mode}) and officially closed with ISO 9001:2015 certification (${certNum}).`,
      actor: "QMS Coordinator",
      tone: "green"
    });

    notifyChange("EXTERNAL_AUDIT_CLOSED", audit);

    res.json({
      success: true,
      message: `External Audit process approved by External Auditor (${mode}) and successfully closed by QMS Coordinator`,
      data: audit
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
