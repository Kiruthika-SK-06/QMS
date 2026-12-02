import jwt from "jsonwebtoken";
import { Audit } from "../models/Audit.js";
import { broadcastRealtimeEvent } from "../utils/realtime.js";
import { persistNotification } from "../utils/persistNotification.js";
import { normalizeUserCreatedRecord } from "../utils/schemaHelpers.js";
import { requireDbConnection } from "../config/db.js";
import { generateAuditId, advanceCounterAboveExplicitId, isDuplicateKeyError } from "../utils/idGenerator.js";
import { getJwtSecret } from "../config/jwt.js";
import { resolveTransitionConflict } from "../utils/workflowTransitions.js";

const formatNow = () => {
  const d = new Date();
  return d.toISOString().replace("T", " ").substring(0, 19);
};

const pushNotification = (title, text, targetRole = "all") =>
  persistNotification({ title, text, targetRole }, { broadcast: true });

const sortAuditsList = (list) => {
  const dummyIds = new Set(["IA-2026-001", "IA-2026-002", "IA-2026-003"]);
  return [...list].sort((a, b) => {
    const aIsNew = a.isUserCreated === true || a.isNew === true || (!dummyIds.has(a.id) && !a.id?.endsWith("-001") && !a.id?.endsWith("-002") && !a.id?.endsWith("-003"));
    const bIsNew = b.isUserCreated === true || b.isNew === true || (!dummyIds.has(b.id) && !b.id?.endsWith("-001") && !b.id?.endsWith("-002") && !b.id?.endsWith("-003"));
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

// POST /api/audit/sync - Non-destructive compatibility endpoint (MongoDB remains authoritative)
export const syncAudits = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot synchronize internal audits.")) return;

    const dbAudits = await Audit.find({}).lean();
    const sorted = sortAuditsList(dbAudits.map(normalizeUserCreatedRecord));
    res.json({ success: true, count: sorted.length, data: sorted });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/audit (Role-filtered, strictly from MongoDB)
export const getAllAudits = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot fetch internal audits.")) return;

    let userRole = req.user?.role;
    let userName = req.user?.name;

    if (!userRole && req.headers["authorization"]?.startsWith("Bearer ")) {
      try {
        const token = req.headers["authorization"].split(" ")[1];
        const decoded = jwt.verify(token, getJwtSecret());
        if (decoded) {
          userRole = decoded.role;
          userName = decoded.name;
        }
      } catch (e) { }
    }

    const rawList = await Audit.find({}).lean();
    let list = rawList.map(normalizeUserCreatedRecord);

    if (userRole === "owner") {
      list = list.filter(
        (a) =>
          a.stage >= 3 &&
          ((a.process && a.process.toLowerCase().includes("course")) ||
            (userName && a.internalAuditee?.name && a.internalAuditee.name.toLowerCase().includes(userName.toLowerCase())))
      );
    } else if (userRole === "auditor") {
      list = list.filter((a) => a.stage >= 3);
    }

    const sorted = sortAuditsList(list);
    res.json({ success: true, count: sorted.length, data: sorted });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/audit/:id
export const getAuditById = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot fetch internal audit.")) return;

    const audit = await Audit.findOne({ id: req.params.id }).lean();
    if (!audit) {
      return res.status(404).json({ success: false, message: "Internal Audit not found" });
    }
    res.json({ success: true, data: normalizeUserCreatedRecord(audit) });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/audit - Schedule New Internal Audit (Submitted to Trust Head for Approval)
export const createAudit = async (req, res) => {
  try {
    const {
      id: requestedId,
      title,
      process,
      processId,
      date,
      startDate: rawStartDate,
      venue,
      scope,
      objectives,
      internalAuditor,
      internalAuditee,
      scheduledBy
    } = req.body;

    const startDate = date || rawStartDate;

    if (!title || !process || !startDate) {
      return res.status(400).json({ success: false, message: "Title, process, and audit date are required." });
    }

    if (!internalAuditor || !internalAuditor.name) {
      return res.status(400).json({ success: false, message: "Internal Auditor assignment is required." });
    }

    if (!internalAuditee || !internalAuditee.name) {
      return res.status(400).json({ success: false, message: "Internal Auditee assignment is required." });
    }

    if (!requireDbConnection(res, "Database connection unavailable. Cannot schedule internal audit.")) return;

    const year = new Date().getFullYear();
    const explicitId = typeof requestedId === "string" ? requestedId.trim() : "";
    if (explicitId) {
      const existsInDb = await Audit.exists({ id: explicitId });
      if (existsInDb) {
        return res.status(409).json({ success: false, message: `Internal Audit with ID '${explicitId}' already exists.` });
      }
    }

    const id = explicitId || (await generateAuditId(year));

    const scheduledDateStr = startDate;
    const auditorName = internalAuditor.name;
    const auditeeName = internalAuditee.name;
    const userCreatedFlag =
      typeof req.body.isUserCreated === "boolean"
        ? req.body.isUserCreated
        : typeof req.body.isNew === "boolean"
          ? Boolean(req.body.isNew)
          : true;

    const newAudit = {
      id,
      isUserCreated: userCreatedFlag,
      isNew: userCreatedFlag,
      createdAt: req.body.createdAt || Date.now(),
      title,
      process,
      processId: processId || "PROC-001",
      date: startDate,
      startDate,
      endDate: startDate,
      scheduledDate: scheduledDateStr,
      auditDates: { startDate, endDate: startDate },
      venue: venue || "Academic Operations Wing / Main Boardroom",
      scope: scope || `Full quality conformance & ISO 9001:2015 operational audit for ${process}.`,
      objectives: objectives || "Verify procedural adherence, records accuracy, and continuous quality improvement.",
      status: "Awaiting Trust Head Approval",
      stage: 2,
      stageLabel: "Awaiting Trust Head Approval",
      scheduledBy: {
        name: req.user?.name || scheduledBy?.name || "QMS Coordinator",
        role: req.user?.roleTitle || "QMS Coordinator",
        date: formatNow()
      },
      internalAuditor: {
        id: internalAuditor.id || "IA-001",
        name: auditorName,
        department: internalAuditor.department || "Internal Quality Audit",
        email: internalAuditor.email || "auditor@cdac.in"
      },
      internalAuditee: {
        id: internalAuditee.id || "CC-001",
        name: auditeeName,
        department: internalAuditee.department || process,
        email: internalAuditee.email || "coordinator@cdac.in"
      },
      scheduleShared: null,
      trustHeadConfirmation: null,
      noticingSheet: null,
      ncDocs: null,
      auditeeClosure: null,
      qmsFinalClosure: null,
      timeline: [
        {
          action: "Audit Scheduled & Sent to Trust Head",
          actor: `${req.user?.name || "QMS Coordinator"} (QMS Coordinator)`,
          timestamp: formatNow(),
          details: `Scheduled ${process} audit for ${scheduledDateStr}. Auditor: ${auditorName}, Auditee: ${auditeeName}. Automatically submitted to Trust Head for approval.`
        }
      ]
    };

    const { isNew: _ignoreIsNew, ...auditToCreate } = newAudit;
    const createdDoc = await Audit.create(auditToCreate);
    if (explicitId) {
      await advanceCounterAboveExplicitId(`IA-${year}`, explicitId, Audit, {
        regex: new RegExp(`^IA-${year}-(\\d+)$`)
      });
    }
    const createdRecord = normalizeUserCreatedRecord(createdDoc.toObject());

    await pushNotification(
      "Internal Audit Approval Required",
      `QMS Coordinator scheduled "${title}" (${process}) for ${scheduledDateStr}. Please review and approve the schedule.`,
      "Head"
    );

    await pushNotification(
      "Audit Schedule Sent for Approval",
      `Internal Audit schedule ${id} (${process}) sent to Trust Head for approval.`,
      "qm"
    );

    broadcastRealtimeEvent("audit_scheduled", {
      auditId: id,
      title,
      process,
      scheduledDate: scheduledDateStr
    });

    res.status(201).json({
      success: true,
      message: "Internal Audit scheduled & sent to Trust Head for approval.",
      data: createdRecord
    });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      return res.status(409).json({ success: false, message: "Internal Audit ID already exists." });
    }
    const code = error.statusCode || (error.name === "ValidationError" ? 400 : 500);
    res.status(code).json({ success: false, message: error.message });
  }
};

// POST /api/audit/:id/confirm-schedule - Trust Head approves audit schedule
export const confirmSchedule = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot approve audit schedule.")) return;

    if (req.user?.role !== "Head") {
      return res.status(403).json({
        success: false,
        message: "Unauthorized: Only Trust Head can confirm the audit schedule."
      });
    }

    const existing = await Audit.findOne({ id: req.params.id }).lean();
    if (!existing) {
      return res.status(404).json({ success: false, message: "Internal Audit not found" });
    }

    const userName = req.user?.name || "Trust Head";
    const userRole = req.user?.roleTitle || "Trust Head";
    const remarks = req.body?.remarks || "Audit schedule ratified and authorized for execution.";

    const trustHeadConfirmation = {
      confirmed: true,
      confirmedBy: userName,
      confirmedRole: userRole,
      confirmedAt: formatNow(),
      remarks
    };

    const timelineEntry = {
      action: "Schedule Approved by Trust Head",
      actor: `${userName} (${userRole})`,
      timestamp: formatNow(),
      details: `Trust Head ratified the audit schedule. Automated approval notification dispatched to QMS Coordinator to distribute schedule.`
    };

    const updated = await Audit.findOneAndUpdate(
      {
        id: existing.id,
        stage: 2,
        "trustHeadConfirmation.confirmed": { $ne: true }
      },
      {
        $set: {
          trustHeadConfirmation,
          status: "Approved by Trust Head",
          stage: 2.5,
          stageLabel: "Approved by Trust Head (Pending QMS Distribution)"
        },
        $push: { timeline: timelineEntry }
      },
      { returnDocument: "after" }
    ).lean();
    if (!updated) {
      return resolveTransitionConflict(
        res,
        Audit,
        req.params.id,
        "Internal Audit",
        (cur) =>
          cur.trustHeadConfirmation?.confirmed || cur.stage > 2
            ? `Schedule has already been confirmed or advanced (stage ${cur.stage}, status: ${cur.status}).`
            : `Cannot confirm schedule at stage ${cur.stage} (${cur.status}). Expected stage 2.`
      );
    }

    const audit = normalizeUserCreatedRecord(updated);

    await pushNotification(
      "Audit Schedule Approved by Trust Head",
      `Trust Head (${userName}) has approved the audit schedule for ${audit.process} (${audit.id}). You can now share the schedule with Course Coordinators, Trust Head, and Internal Auditors.`,
      "qm"
    );

    broadcastRealtimeEvent("audit_schedule_confirmed", {
      auditId: audit.id,
      title: audit.title,
      confirmedBy: userName
    });

    res.json({
      success: true,
      message: "Audit schedule approved by Trust Head. Notification automatically dispatched to QMS Coordinator.",
      data: audit
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/audit/:id/share-schedule - QMS Coordinator shares schedule to Course Coordinators, Trust Head & Auditors
export const shareSchedule = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot share audit schedule.")) return;

    if (req.user?.role !== "qm") {
      return res.status(403).json({
        success: false,
        message: "Unauthorized: Only QMS Coordinator can share the audit schedule."
      });
    }

    const existing = await Audit.findOne({ id: req.params.id }).lean();
    if (!existing) {
      return res.status(404).json({ success: false, message: "Internal Audit not found" });
    }

    const userName = req.user?.name || "QMS Coordinator";
    const userRole = req.user?.roleTitle || "QMS Coordinator";

    const scheduleShared = {
      shared: true,
      sharedAt: formatNow(),
      sharedBy: `${userName} (${userRole})`,
      docTitle: `Internal_Audit_Schedule_${existing.id}.pdf`,
      recipients: [
        { role: "Course Coordinator (Auditee)", name: existing.internalAuditee?.name, email: existing.internalAuditee?.email },
        { role: "Trust Head", name: "Trust Head", email: "trusthead@cdac.in" },
        { role: "Internal Auditor", name: existing.internalAuditor?.name, email: existing.internalAuditor?.email }
      ]
    };

    const timelineEntry = {
      action: "Schedule Dispatched to All Stakeholders",
      actor: `${userName} (${userRole})`,
      timestamp: formatNow(),
      details: `QMS Coordinator officially dispatched confirmed audit schedule to Course Coordinator (${existing.internalAuditee?.name}), Trust Head (Trust Head), and Internal Auditor (${existing.internalAuditor?.name}).`
    };

    const updated = await Audit.findOneAndUpdate(
      {
        id: existing.id,
        stage: 2.5,
        "trustHeadConfirmation.confirmed": true,
        "scheduleShared.shared": { $ne: true }
      },
      {
        $set: {
          scheduleShared,
          status: "Schedule Dispatched",
          stage: 3,
          stageLabel: "Schedule Dispatched (Audit in Progress)"
        },
        $push: { timeline: timelineEntry }
      },
      { returnDocument: "after" }
    ).lean();
    if (!updated) {
      return resolveTransitionConflict(
        res,
        Audit,
        req.params.id,
        "Internal Audit",
        (cur) =>
          cur.scheduleShared?.shared || cur.stage >= 3
            ? `Audit schedule has already been shared (stage ${cur.stage}, status: ${cur.status}).`
            : `Cannot share schedule before Trust Head approval at stage 2.5 (current stage ${cur.stage}, status: ${cur.status}).`
      );
    }

    const audit = normalizeUserCreatedRecord(updated);

    await pushNotification(
      "Internal Audit Schedule Announced",
      `Internal Audit (${audit.id}) for ${audit.process} scheduled for ${audit.scheduledDate}. Auditor: ${audit.internalAuditor?.name}.`,
      "owner"
    );
    await pushNotification(
      "Internal Audit Assignment - Ready for Execution",
      `Audit schedule for ${audit.process} (${audit.id}) has been shared. Please conduct audit inspection and submit Noticing Sheet to QMS Coordinator.`,
      "auditor"
    );
    await pushNotification(
      "Audit Schedule Dispatched",
      `Internal Audit (${audit.id}) schedule has been dispatched to all stakeholders.`,
      "Head"
    );
    await pushNotification(
      "Audit Schedule Dispatched to All",
      `Schedule for ${audit.process} (${audit.id}) shared with Course Coordinators, Trust Head, and Internal Auditors.`,
      "qm"
    );

    broadcastRealtimeEvent("audit_schedule_shared", {
      auditId: audit.id,
      title: audit.title,
      sharedBy: userName
    });

    res.json({
      success: true,
      message: `Audit schedule for ${audit.id} successfully shared with Course Coordinators, Trust Head, and Internal Auditors.`,
      data: audit
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/audit/:id/noticing-sheet - Internal Auditor shares Noticing Sheet to QMS Coordinator
export const submitNoticingSheet = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot submit noticing sheet.")) return;

    if (req.user?.role !== "auditor") {
      return res.status(403).json({
        success: false,
        message: "Unauthorized: Only Internal Auditor can submit the Noticing Sheet."
      });
    }

    const existing = await Audit.findOne({ id: req.params.id }).lean();
    if (!existing) {
      return res.status(404).json({ success: false, message: "Internal Audit not found" });
    }

    const userName = req.user?.name || existing.internalAuditor?.name || "Internal Auditor";
    const userRole = req.user?.roleTitle || "Internal Auditor";
    const { sheetNo, summary, findings, fileName, fileData } = req.body || {};

    const parsedFindings = Array.isArray(findings) && findings.length > 0 ? findings : [
      {
        id: `NC-01`,
        type: "Minor NC",
        clause: "ISO 9001:2015 Clause 8.5.1",
        description: summary || "Process documentation record gap identified during sample verification.",
        targetDate: new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString().split("T")[0]
      }
    ];

    const noticingSheet = {
      submitted: true,
      sheetNo: sheetNo || `NS-${new Date().getFullYear()}-${String(Math.floor(100 + Math.random() * 900))}`,
      submittedBy: `${userName} (${userRole})`,
      submittedAt: formatNow(),
      fileName: fileName || `Noticing_Sheet_${existing.id}.pdf`,
      fileData: fileData || null,
      summary: summary || "Auditing completed across operational records. Identified actionable non-conformance items.",
      findings: parsedFindings
    };

    const timelineEntry = {
      action: "Noticing Sheet Submitted",
      actor: `${userName} (${userRole})`,
      timestamp: formatNow(),
      details: `Internal Auditor submitted Noticing Sheet (${noticingSheet.sheetNo}) to QMS Coordinator only.`
    };

    const updated = await Audit.findOneAndUpdate(
      {
        id: existing.id,
        stage: 3,
        "scheduleShared.shared": true,
        "noticingSheet.submitted": { $ne: true }
      },
      {
        $set: {
          noticingSheet,
          status: "Noticing Sheet Submitted",
          stage: 4,
          stageLabel: "Noticing Sheet Submitted (Under QMS Review)"
        },
        $push: { timeline: timelineEntry }
      },
      { returnDocument: "after" }
    ).lean();
    if (!updated) {
      return resolveTransitionConflict(
        res,
        Audit,
        req.params.id,
        "Internal Audit",
        (cur) =>
          cur.noticingSheet?.submitted || cur.stage >= 4
            ? `Noticing Sheet has already been submitted (stage ${cur.stage}, status: ${cur.status}).`
            : `Cannot submit Noticing Sheet before schedule is shared at stage 3 (current stage ${cur.stage}, status: ${cur.status}).`
      );
    }

    const audit = normalizeUserCreatedRecord(updated);

    await pushNotification(
      "Noticing Sheet Submitted by Auditor",
      `Internal Auditor (${userName}) submitted Noticing Sheet for ${audit.process} (${audit.id}). Please review and share NC Docs.`,
      "qm"
    );

    broadcastRealtimeEvent("noticing_sheet_submitted", {
      auditId: audit.id,
      title: audit.title,
      submittedBy: userName
    });

    res.json({
      success: true,
      message: "Noticing Sheet submitted and shared with QMS Coordinator for review.",
      data: audit
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/audit/:id/share-nc-docs - QMS Coordinator reviews & shares NC docs to Auditor & Auditee
export const shareNCDocs = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot share NC documents.")) return;

    if (req.user?.role !== "qm") {
      return res.status(403).json({
        success: false,
        message: "Unauthorized: Only QMS Coordinator can share NC documents."
      });
    }

    const existing = await Audit.findOne({ id: req.params.id }).lean();
    if (!existing) {
      return res.status(404).json({ success: false, message: "Internal Audit not found" });
    }

    const userName = req.user?.name || "QMS Coordinator";
    const userRole = req.user?.roleTitle || "QMS Coordinator";
    const { remarks, fileName } = req.body || {};

    const ncDocs = {
      shared: true,
      sharedBy: `${userName} (${userRole})`,
      sharedAt: formatNow(),
      fileName: fileName || `NC_Formal_Notice_${existing.id}.pdf`,
      remarks: remarks || "Noticing Sheet reviewed and validated. Formal Non-Conformance notice issued to Auditee for corrective action.",
      sharedWith: [
        { role: "Internal Auditor", name: existing.internalAuditor?.name, email: existing.internalAuditor?.email },
        { role: "Internal Auditee (Course Coordinator)", name: existing.internalAuditee?.name, email: existing.internalAuditee?.email }
      ]
    };

    const timelineEntry = {
      action: "NC Docs Shared",
      actor: `${userName} (${userRole})`,
      timestamp: formatNow(),
      details: `QMS Coordinator reviewed Noticing Sheet and shared official NC Docs with ${existing.internalAuditee?.name} (Auditee) and ${existing.internalAuditor?.name} (Auditor).`
    };

    const updated = await Audit.findOneAndUpdate(
      {
        id: existing.id,
        stage: 4,
        "noticingSheet.submitted": true,
        "ncDocs.shared": { $ne: true }
      },
      {
        $set: {
          ncDocs,
          status: "NC Docs Shared",
          stage: 5,
          stageLabel: "NC Docs Shared (Action Required: Auditee CAPA)"
        },
        $push: { timeline: timelineEntry }
      },
      { returnDocument: "after" }
    ).lean();
    if (!updated) {
      return resolveTransitionConflict(
        res,
        Audit,
        req.params.id,
        "Internal Audit",
        (cur) =>
          cur.ncDocs?.shared || cur.stage >= 5
            ? `NC Docs have already been shared (stage ${cur.stage}, status: ${cur.status}).`
            : `Cannot share NC Docs before Noticing Sheet is submitted at stage 4 (current stage ${cur.stage}, status: ${cur.status}).`
      );
    }

    const audit = normalizeUserCreatedRecord(updated);

    await pushNotification(
      "NC Docs Issued - Corrective Action Required",
      `QMS Coordinator has issued NC Docs for ${audit.process} (${audit.id}). Please review findings, take corrective action, and close the NC.`,
      "owner"
    );

    await pushNotification(
      "NC Docs Distributed to Auditee",
      `NC Docs for ${audit.process} (${audit.id}) have been issued to Course Coordinator by QMS Coordinator.`,
      "auditor"
    );

    broadcastRealtimeEvent("nc_docs_shared", {
      auditId: audit.id,
      title: audit.title,
      sharedBy: userName
    });

    res.json({
      success: true,
      message: "NC Documents successfully shared to Internal Auditor and Auditee.",
      data: audit
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/audit/:id/auditee-close - Auditee implements corrective action & closes NC
export const auditeeClose = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot close NC.")) return;

    if (req.user?.role !== "owner") {
      return res.status(403).json({
        success: false,
        message: "Unauthorized: Only the Auditee (Course Coordinator) can close NC action items."
      });
    }

    const existing = await Audit.findOne({ id: req.params.id }).lean();
    if (!existing) {
      return res.status(404).json({ success: false, message: "Internal Audit not found" });
    }

    const userName = req.user?.name || existing.internalAuditee?.name || "Course Coordinator";
    const userRole = req.user?.roleTitle || "Course Coordinator";
    const { rootCause, correctiveAction, evidenceFileName, remarks } = req.body;

    if (!correctiveAction) {
      return res.status(400).json({ success: false, message: "Corrective Action taken description is required." });
    }

    const auditeeClosure = {
      closed: true,
      closedBy: `${userName} (${userRole})`,
      closedAt: formatNow(),
      rootCause: rootCause || "Operational procedure delay during transition period.",
      correctiveAction,
      evidenceFileName: evidenceFileName || `CAPA_Evidence_${existing.id}.pdf`,
      remarks: remarks || "Corrective actions completed and validated. Passed to QMS Coordinator for final review."
    };

    const timelineEntry = {
      action: "Audit Process Closed by Auditee",
      actor: `${userName} (${userRole})`,
      timestamp: formatNow(),
      details: `Corrective Action Plan & Evidence submitted by ${userRole}. Passed to QMS Coordinator for final sign-off.`
    };

    const updated = await Audit.findOneAndUpdate(
      {
        id: existing.id,
        stage: 5,
        "ncDocs.shared": true,
        "auditeeClosure.closed": { $ne: true }
      },
      {
        $set: {
          auditeeClosure,
          status: "Pending QMS Sign-off",
          stage: 6,
          stageLabel: "Process Closed by Auditee (Pending QMS Sign-off)"
        },
        $push: { timeline: timelineEntry }
      },
      { returnDocument: "after" }
    ).lean();
    if (!updated) {
      return resolveTransitionConflict(
        res,
        Audit,
        req.params.id,
        "Internal Audit",
        (cur) =>
          cur.auditeeClosure?.closed || cur.stage >= 6
            ? `Auditee closure has already been submitted (stage ${cur.stage}, status: ${cur.status}).`
            : `Cannot close NC before NC Docs are shared at stage 5 (current stage ${cur.stage}, status: ${cur.status}).`
      );
    }

    const audit = normalizeUserCreatedRecord(updated);

    await pushNotification(
      "Audit Process Closed by Auditee - Final Sign-off Required",
      `Internal audit process for ${audit.process} (${audit.id}) has been closed by ${userName} with CAPA. Passed to QMS Coordinator for final sign-off.`,
      "qm"
    );
    await pushNotification(
      "Audit Process Closed & Passed to QMS",
      `Internal audit process for ${audit.process} (${audit.id}) has been closed by ${userName} and passed to QMS Coordinator for final sign-off.`,
      "all"
    );

    broadcastRealtimeEvent("auditee_closed", {
      auditId: audit.id,
      title: audit.title,
      closedBy: userName
    });

    res.json({
      success: true,
      message: "Audit process closed by Auditee and passed to QMS Coordinator for final sign-off.",
      data: audit
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/audit/:id/final-close - QMS Coordinator closes audit, completing entire process
export const finalCloseAudit = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot complete audit.")) return;

    if (req.user?.role !== "qm") {
      return res.status(403).json({
        success: false,
        message: "Unauthorized: Only QMS Coordinator can perform final audit sign-off."
      });
    }

    const existing = await Audit.findOne({ id: req.params.id }).lean();
    if (!existing) {
      return res.status(404).json({ success: false, message: "Internal Audit not found" });
    }

    const userName = req.user?.name || "QMS Coordinator";
    const userRole = req.user?.roleTitle || "QMS Coordinator";
    const { remarks } = req.body || {};

    const qmsFinalClosure = {
      closed: true,
      closedBy: `${userName} (${userRole})`,
      closedAt: formatNow(),
      remarks: remarks || "All corrective action evidences thoroughly reviewed, verified with process logs, and found fully conforming with ISO 9001:2015. Audit officially closed.",
      completedAt: formatNow()
    };

    const timelineEntry = {
      action: "Final Audit Closed",
      actor: `${userName} (${userRole})`,
      timestamp: formatNow(),
      details: `QMS Coordinator verified CAPA effectiveness and closed the entire audit process.`
    };

    const updated = await Audit.findOneAndUpdate(
      {
        id: existing.id,
        stage: 6,
        "auditeeClosure.closed": true,
        "qmsFinalClosure.closed": { $ne: true }
      },
      {
        $set: {
          qmsFinalClosure,
          status: "Completed",
          stage: 7,
          stageLabel: "Completed / Closed"
        },
        $push: { timeline: timelineEntry }
      },
      { returnDocument: "after" }
    ).lean();
    if (!updated) {
      return resolveTransitionConflict(
        res,
        Audit,
        req.params.id,
        "Internal Audit",
        (cur) =>
          cur.qmsFinalClosure?.closed || cur.stage >= 7
            ? `Internal Audit has already been finalized and closed (stage ${cur.stage}, status: ${cur.status}).`
            : `Cannot finalize audit before Auditee closure at stage 6 (current stage ${cur.stage}, status: ${cur.status}).`
      );
    }

    const audit = normalizeUserCreatedRecord(updated);

    await pushNotification(
      "Internal Audit Completed & Officially Closed",
      `Internal Audit (${audit.id}) for ${audit.process} has been fully completed and closed by QMS Coordinator (${userName}). The entire audit workflow is complete.`,
      "all"
    );

    broadcastRealtimeEvent("audit_final_closed", {
      auditId: audit.id,
      title: audit.title,
      closedBy: userName
    });

    res.json({
      success: true,
      message: `Internal Audit ${audit.id} has been fully closed. The entire audit process is now completed!`,
      data: audit
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/audit/:id/download/:type - Download simulated official Audit Document / Certificate
export const downloadAuditDoc = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot download audit report.")) return;

    const rawAudit = await Audit.findOne({ id: req.params.id }).lean();
    if (!rawAudit) {
      return res.status(404).json({ success: false, message: "Internal Audit not found" });
    }
    const audit = normalizeUserCreatedRecord(rawAudit);

    const type = req.params.type || "full";
    const fileName = `Audit_${audit.id}_${type.toUpperCase()}.txt`;

    const reportContent = `
================================================================================
          CENTRE FOR DEVELOPMENT OF ADVANCED COMPUTING (C-DAC)
              QUALITY MANAGEMENT SYSTEM - INTERNAL QUALITY AUDIT (IQA)
================================================================================

AUDIT REFERENCE:       ${audit.id}
AUDIT TITLE:           ${audit.title}
PROCESS AUDITED:       ${audit.process}
SCHEDULED DATES:       ${audit.scheduledDate}
VENUE / MODE:          ${audit.venue}
CURRENT STAGE:         Stage ${audit.stage}/7 - ${audit.stageLabel}
OVERALL STATUS:        ${String(audit.status || "").toUpperCase()}

--------------------------------------------------------------------------------
KEY STAKEHOLDERS & PARTICIPANTS
--------------------------------------------------------------------------------
* QMS Coordinator:     ${audit.scheduledBy?.name || "QMS Coordinator"}
* Trust Head:          ${audit.trustHeadConfirmation?.confirmedBy || "Trust Head"}
* Internal Auditor:    ${audit.internalAuditor?.name} (${audit.internalAuditor?.department})
* Internal Auditee:    ${audit.internalAuditee?.name} (${audit.internalAuditee?.department})

--------------------------------------------------------------------------------
1. AUDIT SCOPE & OBJECTIVES
--------------------------------------------------------------------------------
${audit.scope}

--------------------------------------------------------------------------------
2. SCHEDULE SHARING & TRUST HEAD CONFIRMATION
--------------------------------------------------------------------------------
* Schedule Dispatched: ${audit.scheduleShared ? `Yes, on ${audit.scheduleShared.sharedAt} by ${audit.scheduleShared.sharedBy}` : "Pending Dispatch"}
* Trust Head Status:   ${audit.trustHeadConfirmation ? `CONFIRMED on ${audit.trustHeadConfirmation.confirmedAt}` : "Pending Confirmation"}
* Trust Head Remarks:  ${audit.trustHeadConfirmation?.remarks || "N/A"}

--------------------------------------------------------------------------------
3. AUDIT FINDINGS & NOTICING SHEET (INTERNAL AUDITOR)
--------------------------------------------------------------------------------
* Noticing Sheet Ref:  ${audit.noticingSheet?.sheetNo || "N/A"}
* Submitted By:        ${audit.noticingSheet?.submittedBy || "N/A"} on ${audit.noticingSheet?.submittedAt || "N/A"}
* Summary:             ${audit.noticingSheet?.summary || "Audit not completed yet."}
* Findings & NCs:
${(audit.noticingSheet?.findings || []).map((f, i) => `   [${i + 1}] ${f.id} (${f.type}) - ${f.clause}: ${f.description}`).join("\n") || "   None"}

--------------------------------------------------------------------------------
4. FORMAL NC NOTICE & DISTRIBUTION (QMS COORDINATOR)
--------------------------------------------------------------------------------
* NC Notice Shared:    ${audit.ncDocs ? `Yes, on ${audit.ncDocs.sharedAt} by ${audit.ncDocs.sharedBy}` : "Pending Review"}
* QMS Remarks:         ${audit.ncDocs?.remarks || "N/A"}

--------------------------------------------------------------------------------
5. AUDITEE CORRECTIVE ACTION & CLOSURE (AUDITEE)
--------------------------------------------------------------------------------
* Closure Status:      ${audit.auditeeClosure ? `SUBMITTED on ${audit.auditeeClosure.closedAt} by ${audit.auditeeClosure.closedBy}` : "Pending Auditee Action"}
* Root Cause Analysis: ${audit.auditeeClosure?.rootCause || "N/A"}
* Corrective Action:   ${audit.auditeeClosure?.correctiveAction || "N/A"}
* Evidence Attached:   ${audit.auditeeClosure?.evidenceFileName || "N/A"}

--------------------------------------------------------------------------------
6. FINAL AUDIT CLOSURE & QMS SIGN-OFF
--------------------------------------------------------------------------------
* Final Sign-off:      ${audit.qmsFinalClosure ? `OFFICIALLY CLOSED on ${audit.qmsFinalClosure.closedAt} by ${audit.qmsFinalClosure.closedBy}` : "In Progress"}
* Final QMS Remarks:   ${audit.qmsFinalClosure?.remarks || "Awaiting final QMS sign-off."}

--------------------------------------------------------------------------------
AUDIT TRAIL & LOGS
--------------------------------------------------------------------------------
${(audit.timeline || []).map((t, idx) => `[${idx + 1}] ${t.timestamp} | ${t.action} | ${t.actor}\n    -> ${t.details}`).join("\n")}

================================================================================
Certified ISO 9001:2015 Quality Record • Electronically Signed & Verified
================================================================================
`;

    res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    return res.send(reportContent);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
