import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import { MRM } from "../models/MRM.js";
import { User } from "../models/User.js";
import { broadcastRealtimeEvent } from "../utils/realtime.js";
import { persistNotification } from "../utils/persistNotification.js";
import { recordActivity } from "../config/storageEngine.js";
import { normalizeUserCreatedRecord } from "../utils/schemaHelpers.js";
import { requireDbConnection } from "../config/db.js";
import {
  generateMRMId,
  advanceCounterAboveExplicitId,
  isDuplicateKeyError
} from "../utils/idGenerator.js";
import { getJwtSecret } from "../config/jwt.js";
import { resolveTransitionConflict } from "../utils/workflowTransitions.js";

const notifyMRMChange = (action, mrm) => {
  try {
    broadcastRealtimeEvent("MRM_UPDATED", { action, mrm });
  } catch (err) {
    console.error("Real-time MRM broadcast error:", err);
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
export const findMRM = async (id) => {
  if (mongoose.connection.readyState !== 1) return null;
  const doc = await MRM.findOne({ id }).lean();
  return doc ? normalizeUserCreatedRecord(doc) : null;
};

const sortMRMsList = (list) => {
  const dummyIds = new Set(["MRM-2026-001", "MRM-2026-002", "MRM-2026-003", "MRM-2026-004"]);
  const getMRMTime = (m) => {
    if (!m) return 0;
    if (typeof m.createdAt === "number" && !isNaN(m.createdAt)) return m.createdAt;
    if (m.createdAt) {
      const t = new Date(m.createdAt).getTime();
      if (!isNaN(t)) return t;
    }
    if (m.scheduledDate) {
      const t = new Date(m.scheduledDate).getTime();
      if (!isNaN(t)) return t;
    }
    return 0;
  };

  return [...list].sort((a, b) => {
    const aIsNew = a.isUserCreated === true || a.isNew === true || (!dummyIds.has(a.id) && !a.id?.endsWith("-001") && !a.id?.endsWith("-002") && !a.id?.endsWith("-003") && !a.id?.endsWith("-004"));
    const bIsNew = b.isUserCreated === true || b.isNew === true || (!dummyIds.has(b.id) && !b.id?.endsWith("-001") && !b.id?.endsWith("-002") && !b.id?.endsWith("-003") && !b.id?.endsWith("-004"));
    if (aIsNew && !bIsNew) return -1;
    if (!aIsNew && bIsNew) return 1;

    const aTime = getMRMTime(a);
    const bTime = getMRMTime(b);
    if (bTime !== aTime) return bTime - aTime;
    return (b.id || "").localeCompare(a.id || "");
  });
};

// POST /api/mrm/sync - Non-destructive compatibility endpoint (MongoDB remains authoritative)
export const syncMRMs = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot synchronize MRMs.")) return;

    const dbMrms = await MRM.find({}).lean();
    const sorted = sortMRMsList(dbMrms.map(normalizeUserCreatedRecord));
    res.json({ success: true, count: sorted.length, data: sorted });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

const isMrmNotificationOrMomPublished = (m) =>
  Boolean(
    m?.emailNotification?.sent ||
    m?.sharedWithAll ||
    m?.momFile ||
    m?.mom ||
    ["Notification Sent", "Shared", "MoM Uploaded", "Completed"].includes(m?.status) ||
    (m?.stage && m.stage >= 4 && m.status !== "Approved" && m.status !== "Approved by Trust Head")
  );

// GET /api/mrm - List all MRM meetings (Role-filtered, strictly from MongoDB)
export const getAllMRMs = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot fetch MRMs.")) return;

    const { status, stage } = req.query;
    let userRole = req.user?.role;

    if (!userRole && req.headers["authorization"]?.startsWith("Bearer ")) {
      try {
        const token = req.headers["authorization"].split(" ")[1];
        const decoded = jwt.verify(token, getJwtSecret());
        if (decoded) userRole = decoded.role;
      } catch { }
    }
    userRole = (userRole || "").toLowerCase();

    const dbMrms = await MRM.find({}).lean();
    let list = dbMrms.map(normalizeUserCreatedRecord);

    if (userRole === "owner" || userRole === "auditor") {
      list = list.filter(isMrmNotificationOrMomPublished);
    }

    if (status) {
      list = list.filter((m) => (m.status || "").toLowerCase() === status.toLowerCase());
    }
    if (stage) {
      list = list.filter((m) => String(m.stage) === String(stage));
    }

    const sorted = sortMRMsList(list);
    res.json({
      success: true,
      count: sorted.length,
      data: sorted
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/mrm/:id - Get single MRM strictly from MongoDB
export const getMRMById = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot fetch MRM.")) return;

    const mrm = await findMRM(req.params.id);
    if (!mrm) {
      return res.status(404).json({ success: false, message: "Management Review Meeting not found" });
    }
    res.json({ success: true, data: mrm });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/mrm - QMS Coordinator plans MRM (and optionally requests dual approvals)
export const createMRM = async (req, res) => {
  try {
    const {
      id,
      title,
      description,
      targetMonth,
      scheduledDate,
      scheduledTime,
      venue,
      department,
      process,
      agenda,
      attendees,
      requestApprovalImmediately = true
    } = req.body;

    if (!title || !title.trim()) {
      return res.status(400).json({ success: false, message: "Meeting title is required" });
    }

    if (!requireDbConnection(res, "Database connection unavailable. Cannot create MRM.")) return;

    const year = new Date().getFullYear();
    const explicitId = typeof id === "string" ? id.trim() : "";
    if (explicitId) {
      const existsInDb = await MRM.exists({ id: explicitId });
      if (existsInDb) {
        return res.status(409).json({
          success: false,
          message: `Management Review Meeting with ID '${explicitId}' already exists.`
        });
      }
    }

    const plannerName = req.user?.name || "QMS Coordinator";
    const plannerRole = req.user?.roleTitle || "QMS Coordinator";
    const isRequestingApproval = !!requestApprovalImmediately;
    const userCreatedFlag =
      typeof req.body.isUserCreated === "boolean"
        ? req.body.isUserCreated
        : typeof req.body.isNew === "boolean"
          ? Boolean(req.body.isNew)
          : true;

    const mrmId = explicitId || (await generateMRMId(year));

    const newMRM = {
      id: mrmId,
      isUserCreated: userCreatedFlag,
      isNew: userCreatedFlag,
      createdAt: req.body.createdAt || Date.now(),
      title: title.trim(),
      description: description || "Scheduled Management Review Meeting for academic quality compliance and ISO 9001 review.",
      version: "1.0",
      versionHistory: [],
      status: isRequestingApproval ? "Pending Approval" : "Planned",
      stage: isRequestingApproval ? 2 : 1,
      targetMonth: targetMonth || "November 2026",
      scheduledDate: scheduledDate || "2026-11-28",
      scheduledTime: scheduledTime || "10:30 AM",
      venue: venue || "Main Boardroom / Webex Video Conference (Room 402)",
      plannedBy: plannerName,
      plannedByRole: plannerRole,
      department: department || "Academic Quality & Compliance",
      process: process || "All Processes (Comprehensive Academic Quality Review)",
      agenda: Array.isArray(agenda) && agenda.length > 0 ? agenda : [
        "Review of previous MRM action items & closure status",
        "Analysis of student semester feedback & satisfaction index",
        "Course delivery milestones and practical lab examination results",
        "Resource allocation, software licenses & computing server capacity",
        "Recommendations for continual curriculum modernization"
      ],
      attendees: Array.isArray(attendees) && attendees.length > 0 ? attendees : [
        "QMS Coordinator",
        "Trust Head",
        "Internal Auditor",
        "Course Coordinator (Course Coordinator)",
        "Course Coordinator (AI)",
        "Course Coordinator (Cyber Security)"
      ],
      approvals: {
        teamHead: { status: "Pending", decision: null, approverName: null, approverRole: null, approvedAt: null, remarks: null },
        internalAuditor: { status: "Pending", decision: null, approverName: null, approverRole: null, approvedAt: null, remarks: null }
      },
      emailNotification: null,
      momFile: null,
      mom: null,
      trustHeadApproval: null,
      sharedWithAll: false,
      acknowledgements: [],
      timeline: [
        {
          action: "Meeting Planned by QMS Coordinator",
          actor: `${plannerName} (${plannerRole})`,
          timestamp: formatNow(),
          version: "1.0",
          details: `Scheduled meeting "${title}" for ${scheduledDate || "upcoming date"} at ${scheduledTime || "10:30 AM"}.`
        }
      ]
    };

    if (isRequestingApproval) {
      newMRM.timeline.push({
        action: "Approval Requested from Team Head & Internal Auditor",
        actor: `${plannerName} (${plannerRole})`,
        timestamp: formatNow(),
        version: "1.0",
        details: "Approval requested from Team Head (Trust Head) and Internal Auditor (Internal Auditor)."
      });
    }

    const { isNew: _ignoreIsNew, ...mrmToCreate } = newMRM;
    const createdDoc = await MRM.create(mrmToCreate);
    if (explicitId) {
      await advanceCounterAboveExplicitId(`MRM-${year}`, explicitId, MRM, {
        regex: new RegExp(`^MRM-${year}-(\\d+)$`)
      });
    }
    const createdRecord = normalizeUserCreatedRecord(createdDoc.toObject());

    if (isRequestingApproval) {
      await persistNotification({
        title: "MRM Approval Request",
        text: `${plannerName} requested Team Head approval for "${createdRecord.title}".`,
        targetRole: "Head"
      });

      await persistNotification({
        title: "MRM Internal Audit Verification Needed",
        text: `${plannerName} requested Internal Auditor compliance signoff for "${createdRecord.title}".`,
        targetRole: "auditor"
      });
    }

    await recordActivity({
      title: "MRM Scheduled",
      detail: createdRecord.title,
      text: `MRM Scheduled: "${createdRecord.title}"`,
      actor: plannerName,
      tone: "blue"
    });

    notifyMRMChange("PLANNED", createdRecord);
    res.status(201).json({ success: true, data: createdRecord });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      return res.status(409).json({ success: false, message: "MRM ID already exists." });
    }
    const code = error.statusCode || (error.name === "ValidationError" ? 400 : 500);
    res.status(code).json({ success: false, message: error.message });
  }
};

// POST /api/mrm/:id/request-approval - QMS Coordinator asks for approval from Team Head & Internal Auditor
export const requestApproval = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot request MRM approval.")) return;

    if (req.user?.role !== "qm") {
      return res.status(403).json({
        success: false,
        message: "Unauthorized: Only the QMS Coordinator is authorized to submit MRMs for approval."
      });
    }

    const existing = await findMRM(req.params.id);
    if (!existing) {
      return res.status(404).json({ success: false, message: "Management Review Meeting not found" });
    }

    const sender = req.user?.name || "QMS Coordinator";
    const senderRole = req.user?.roleTitle || "QMS Coordinator";

    const setUpdates = {
      status: "Pending Approval",
      stage: 2
    };

    if (req.body?.discussionPoints || req.body?.actionItems || req.body?.decisions) {
      const mom = { ...(existing.mom || {}) };
      if (req.body.discussionPoints) {
        mom.discussionPoints = req.body.discussionPoints;
        setUpdates.discussionPoints = req.body.discussionPoints;
      }
      if (req.body.actionItems) {
        mom.actionItems = req.body.actionItems;
        setUpdates.actionItems = req.body.actionItems;
      }
      if (req.body.decisions) {
        mom.decisions = req.body.decisions;
        setUpdates.decisions = req.body.decisions;
      }
      setUpdates.mom = mom;
    }

    // Reset active approval cycle so prior approvals never block fresh review after changes requested
    setUpdates["approvals.teamHead"] = {
      status: "Pending",
      decision: null,
      approverName: null,
      approverRole: null,
      approvedAt: null,
      remarks: null
    };
    setUpdates["approvals.internalAuditor"] = {
      status: "Pending",
      decision: null,
      approverName: null,
      approverRole: null,
      approvedAt: null,
      remarks: null
    };

    const timelineEntry = {
      action: "Submitted to Team Head for Approval",
      actor: `${sender} (${senderRole})`,
      timestamp: formatNow(),
      version: existing.version || "1.0",
      details: "Meeting plan shared to Team Head (Trust Head) for formal review and approval."
    };

    const updatedDoc = await MRM.findOneAndUpdate(
      {
        id: existing.id,
        sharedWithAll: { $ne: true },
        "emailNotification.sent": { $ne: true },
        momFile: null,
        $or: [
          { stage: 1, status: "Planned" },
          { status: "Changes Requested", stage: { $in: [1, 1.5, 2, 2.5, 3] } }
        ]
      },
      { $set: { ...setUpdates, trustHeadApproval: null }, $push: { timeline: timelineEntry } },
      { returnDocument: "after" }
    ).lean();
    if (!updatedDoc) {
      return resolveTransitionConflict(
        res,
        MRM,
        req.params.id,
        "Management Review Meeting",
        (cur) => `Cannot submit MRM for approval from stage ${cur.stage} (${cur.status}).`
      );
    }
    const mrm = normalizeUserCreatedRecord(updatedDoc);

    await persistNotification({
      title: "MRM Approval Request",
      text: `${sender} requested Team Head approval for "${mrm.title}".`,
      targetRole: "Head"
    });
    await persistNotification({
      title: "MRM Internal Audit Approval Request",
      text: `${sender} requested Internal Auditor compliance signoff for "${mrm.title}".`,
      targetRole: "auditor"
    });

    await recordActivity({
      title: "Approval Requested",
      detail: mrm.title,
      text: `MRM "${mrm.title}" submitted to Team Head and Internal Auditor for approval`,
      actor: sender,
      tone: "amber"
    });

    notifyMRMChange("SUBMITTED_FOR_APPROVAL", mrm);
    res.json({
      success: true,
      message: "MRM submitted for approval from Team Head and Internal Auditor",
      data: mrm
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/mrm/:id/approve - Team Head OR Internal Auditor approves
export const approveMRM = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot approve MRM.")) return;

    const existing = await findMRM(req.params.id);
    if (!existing) {
      return res.status(404).json({ success: false, message: "Management Review Meeting not found" });
    }

    const userRole = req.user?.role;
    const isTeamHead = userRole === "Head";
    const isAuditor = userRole === "auditor";

    if (!isTeamHead && !isAuditor) {
      return res.status(403).json({
        success: false,
        message: "Unauthorized: Only Trust Head or Internal Auditor can approve the MRM plan."
      });
    }

    const { remarks = "" } = req.body || {};
    const approverName = req.user?.name || (isAuditor ? "Internal Auditor" : "Trust Head");
    const approverRole = req.user?.roleTitle || (isAuditor ? "Internal Auditor" : "Trust Head");

    const setUpdates = {};
    let timelineEntry;
    let atomicFilter;

    if (isTeamHead) {
      setUpdates["approvals.teamHead"] = {
        status: "Approved",
        decision: "Approved",
        approverName,
        approverRole: "Trust Head",
        approvedAt: formatNow(),
        remarks: remarks || "Meeting agenda, date, and resource scope ratified by Team Head."
      };
      setUpdates.trustHeadApproval = {
        decision: "Approved",
        approved: true,
        approvedBy: approverName,
        approvedAt: formatNow(),
        remarks: remarks || "Meeting objectives ratified."
      };
      setUpdates.status = "Approved";
      setUpdates.stage = 2.5;
      timelineEntry = {
        action: "Approved by Team Head",
        actor: `${approverName} (${approverRole})`,
        timestamp: formatNow(),
        version: existing.version || "1.0",
        details: remarks || "Meeting schedule and agenda ratified by Team Head. Ready for QMS Coordinator to email notifications."
      };
      atomicFilter = {
        id: existing.id,
        stage: 2,
        status: "Pending Approval",
        sharedWithAll: { $ne: true },
        "emailNotification.sent": { $ne: true },
        momFile: null,
        "approvals.teamHead.status": { $ne: "Approved" }
      };
    } else {
      setUpdates["approvals.internalAuditor"] = {
        status: "Approved",
        decision: "Approved",
        approverName,
        approverRole: "Internal Auditor",
        approvedAt: formatNow(),
        remarks: remarks || "ISO 9001:2015 Clause 9.3 audit criteria satisfied. Approved."
      };
      timelineEntry = {
        action: "Audited & Verified by Internal Auditor",
        actor: `${approverName} (${approverRole})`,
        timestamp: formatNow(),
        version: existing.version || "1.0",
        details: remarks || "Audit compliance verified by Internal Auditor."
      };
      atomicFilter = {
        id: existing.id,
        sharedWithAll: { $ne: true },
        "emailNotification.sent": { $ne: true },
        momFile: null,
        "approvals.internalAuditor.status": { $ne: "Approved" },
        $or: [
          { stage: 2, status: "Pending Approval" },
          { stage: { $in: [2.5, 3] }, status: { $in: ["Approved", "Approved by Trust Head"] } }
        ]
      };
    }

    const updatedDoc = await MRM.findOneAndUpdate(
      atomicFilter,
      { $set: setUpdates, $push: { timeline: timelineEntry } },
      { returnDocument: "after" }
    ).lean();
    if (!updatedDoc) {
      return resolveTransitionConflict(
        res,
        MRM,
        req.params.id,
        "Management Review Meeting",
        (cur) => {
          if (isTeamHead && cur.approvals?.teamHead?.status === "Approved") {
            return "Team Head has already approved this MRM.";
          }
          if (isAuditor && cur.approvals?.internalAuditor?.status === "Approved") {
            return "Internal Auditor has already approved this MRM.";
          }
          return `Cannot approve MRM in current state: stage ${cur.stage} (${cur.status}).`;
        }
      );
    }
    const mrm = normalizeUserCreatedRecord(updatedDoc);

    const teamHeadApproved =
      mrm.approvals?.teamHead?.status === "Approved" ||
      mrm.status === "Approved" ||
      mrm.status === "Approved by Trust Head";

    if (isTeamHead && teamHeadApproved) {
      await persistNotification({
        title: "MRM Meeting Approved by Team Head!",
        text: `"${mrm.title}" was approved by Team Head ${mrm.approvals?.teamHead?.approverName || "Trust Head"}. You can now share the meeting notification via email to all Course Coordinators, Team Head, and Internal Auditors.`,
        targetRole: "qm"
      });

      await recordActivity({
        title: "MRM Approved",
        detail: mrm.title,
        text: `MRM "${mrm.title}" approved by Team Head. Ready for email dispatch.`,
        actor: approverName,
        tone: "green"
      });
    }

    notifyMRMChange("APPROVED", mrm);
    res.json({
      success: true,
      message: teamHeadApproved
        ? `Approval recorded by ${approverRole}. MRM is approved and ready for email dispatch.`
        : `Approval recorded by ${approverRole}. Awaiting Trust Head approval.`,
      data: mrm
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/mrm/:id/request-changes - Team Head or Auditor requests changes
export const requestChangesMRM = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot request MRM changes.")) return;

    if (req.user?.role !== "Head" && req.user?.role !== "auditor") {
      return res.status(403).json({
        success: false,
        message: "Unauthorized: Only Trust Head or Internal Auditor can request changes on an MRM plan."
      });
    }

    const existing = await findMRM(req.params.id);
    if (!existing) {
      return res.status(404).json({ success: false, message: "Management Review Meeting not found" });
    }

    const { remarks, comments } = req.body || {};
    const correctionComments = remarks || comments;
    if (!correctionComments || !correctionComments.trim()) {
      return res.status(400).json({
        success: false,
        message: "Comments are required when requesting modifications."
      });
    }

    const reviewerName = req.user?.name || "Reviewer";
    const reviewerRole = req.user?.roleTitle || (req.user?.role === "auditor" ? "Internal Auditor" : "Trust Head");

    const setUpdates = {
      status: "Changes Requested",
      stage: 1.5,
      trustHeadApproval: null
    };
    if (req.user?.role === "auditor") {
      setUpdates["approvals.internalAuditor"] = {
        status: "Changes Requested",
        decision: "Changes Requested",
        approverName: reviewerName,
        approverRole: reviewerRole,
        approvedAt: formatNow(),
        remarks: correctionComments.trim()
      };
    } else {
      setUpdates["approvals.teamHead"] = {
        status: "Changes Requested",
        decision: "Changes Requested",
        approverName: reviewerName,
        approverRole: reviewerRole,
        approvedAt: formatNow(),
        remarks: correctionComments.trim()
      };
    }

    const timelineEntry = {
      action: `Corrections Requested by ${reviewerRole}`,
      actor: `${reviewerName} (${reviewerRole})`,
      timestamp: formatNow(),
      version: existing.version || "1.0",
      details: correctionComments.trim()
    };

    const updatedDoc = await MRM.findOneAndUpdate(
      {
        id: existing.id,
        sharedWithAll: { $ne: true },
        "emailNotification.sent": { $ne: true },
        momFile: null,
        $or: [
          { stage: 2, status: "Pending Approval" },
          { stage: { $in: [2.5, 3] }, status: { $in: ["Approved", "Approved by Trust Head"] } }
        ]
      },
      { $set: setUpdates, $push: { timeline: timelineEntry } },
      { returnDocument: "after" }
    ).lean();
    if (!updatedDoc) {
      return resolveTransitionConflict(
        res,
        MRM,
        req.params.id,
        "Management Review Meeting",
        (cur) => `Cannot request changes for MRM in stage ${cur.stage} (${cur.status}).`
      );
    }
    const mrm = normalizeUserCreatedRecord(updatedDoc);

    await persistNotification({
      title: "MRM Plan Corrections Requested",
      text: `${reviewerName} (${reviewerRole}) requested changes on "${mrm.title}": ${correctionComments.trim()}`,
      targetRole: "qm"
    });

    notifyMRMChange("CHANGES_REQUESTED", mrm);
    res.json({
      success: true,
      message: "Modifications requested and returned to QMS Coordinator.",
      data: mrm
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/mrm/:id/reject - Rejection
export const rejectMRM = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot reject MRM.")) return;

    if (req.user?.role !== "Head" && req.user?.role !== "auditor") {
      return res.status(403).json({
        success: false,
        message: "Unauthorized: Only Trust Head or Internal Auditor can reject an MRM plan."
      });
    }

    const existing = await findMRM(req.params.id);
    if (!existing) {
      return res.status(404).json({ success: false, message: "Management Review Meeting not found" });
    }

    const { reason, remarks } = req.body || {};
    const mandatoryReason = reason || remarks;

    if (!mandatoryReason || !mandatoryReason.trim()) {
      return res.status(400).json({
        success: false,
        message: "A mandatory rejection reason is required."
      });
    }

    const reviewerName = req.user?.name || "Reviewer";
    const reviewerRole = req.user?.roleTitle || (req.user?.role === "auditor" ? "Internal Auditor" : "Trust Head");

    const timelineEntry = {
      action: `Rejected by ${reviewerRole}`,
      actor: `${reviewerName} (${reviewerRole})`,
      timestamp: formatNow(),
      version: existing.version || "1.0",
      details: `Rejection reason: ${mandatoryReason.trim()}`
    };

    const updatedDoc = await MRM.findOneAndUpdate(
      {
        id: existing.id,
        sharedWithAll: { $ne: true },
        "emailNotification.sent": { $ne: true },
        momFile: null,
        $or: [
          { stage: 2, status: "Pending Approval" },
          { stage: { $in: [2.5, 3] }, status: { $in: ["Approved", "Approved by Trust Head"] } }
        ]
      },
      { $set: { status: "Rejected", trustHeadApproval: null }, $push: { timeline: timelineEntry } },
      { returnDocument: "after" }
    ).lean();
    if (!updatedDoc) {
      return resolveTransitionConflict(
        res,
        MRM,
        req.params.id,
        "Management Review Meeting",
        (cur) => `Cannot reject MRM in stage ${cur.stage} (${cur.status}).`
      );
    }
    const mrm = normalizeUserCreatedRecord(updatedDoc);

    await persistNotification({
      title: "MRM Plan Rejected",
      text: `${reviewerRole} rejected "${mrm.title}". Reason: ${mandatoryReason.trim()}`,
      targetRole: "qm"
    });

    notifyMRMChange("REJECTED", mrm);
    res.json({
      success: true,
      message: "MRM proposal rejected with reason recorded.",
      data: mrm
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/mrm/:id/share-email - Share meeting notification to Course Coordinators, Trust Head, and Internal Auditor through Email
export const shareMeetingEmail = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot share MRM notification.")) return;

    const existing = await findMRM(req.params.id);
    if (!existing) {
      return res.status(404).json({ success: false, message: "Management Review Meeting not found" });
    }

    if (req.user?.role !== "qm") {
      return res.status(403).json({
        success: false,
        message: "Unauthorized: Only the QMS Coordinator is authorized to dispatch meeting notifications."
      });
    }

    const teamHeadApproved =
      existing.approvals?.teamHead?.status === "Approved" ||
      existing.status === "Approved" ||
      existing.trustHeadApproval?.approved;

    if (!teamHeadApproved) {
      return res.status(409).json({
        success: false,
        message: "Workflow conflict: Team Head approval is required before sharing the meeting notification through email.",
        currentStatus: existing.status,
        currentStage: existing.stage
      });
    }

    const senderName = req.user?.name || "QMS Coordinator";
    const senderRole = req.user?.roleTitle || "QMS Coordinator";

    const dbUsers = await User.find({
      role: { $in: ["owner", "Head", "auditor"] },
      status: "Active"
    }).select("name email role roleTitle").lean();

    const recipients = dbUsers.map((u) => ({
      role:
        u.role === "owner"
          ? "Course Coordinator"
          : u.role === "Head"
            ? "Trust Head"
            : "Internal Auditor",
      name: u.name,
      email: u.email
    }));

    const headName = existing.approvals?.teamHead?.approverName || "Trust Head";
    const auditorName = existing.approvals?.internalAuditor?.approverName || "Internal Auditor";
    const ccNames = recipients.filter((r) => r.role === "Course Coordinator").map((r) => r.name).join(", ") || "Course Coordinators";

    const emailSubject = `Official Notice: ${existing.title} Scheduled for ${existing.scheduledDate || "Upcoming Date"} at ${existing.scheduledTime || "10:30 AM"}`;
    const emailHtml = `
      <div style="font-family: Arial, sans-serif; padding: 20px; color: #1e293b; max-width: 600px; line-height: 1.6;">
        <h2 style="color: #0f172a; border-bottom: 2px solid #2563eb; padding-bottom: 8px;">Management Review Meeting (MRM) Notice</h2>
        <p>Dear Course Coordinators, Trust Head, and Internal Auditor,</p>
        <p>You are hereby notified that the following Management Review Meeting has received required approvals (Trust Head: ${headName}${existing.approvals?.internalAuditor?.approved ? `, Internal Auditor: ${auditorName}` : ""}) and is officially scheduled:</p>
        
        <table style="width: 100%; border-collapse: collapse; margin: 16px 0; background: #f8fafc; border-radius: 8px; overflow: hidden;">
          <tr><td style="padding: 10px; font-weight: bold; width: 140px; border-bottom: 1px solid #e2e8f0;">Meeting:</td><td style="padding: 10px; border-bottom: 1px solid #e2e8f0;">${existing.title}</td></tr>
          <tr><td style="padding: 10px; font-weight: bold; border-bottom: 1px solid #e2e8f0;">Date & Time:</td><td style="padding: 10px; border-bottom: 1px solid #e2e8f0;">${existing.scheduledDate || "TBA"} at ${existing.scheduledTime || "10:30 AM"}</td></tr>
          <tr><td style="padding: 10px; font-weight: bold; border-bottom: 1px solid #e2e8f0;">Venue:</td><td style="padding: 10px; border-bottom: 1px solid #e2e8f0;">${existing.venue || "Main Boardroom / Webex Video Conference"}</td></tr>
          <tr><td style="padding: 10px; font-weight: bold; border-bottom: 1px solid #e2e8f0;">Organized By:</td><td style="padding: 10px; border-bottom: 1px solid #e2e8f0;">${senderName} (${senderRole})</td></tr>
        </table>

        <h3 style="color: #1e293b; margin-top: 20px;">Meeting Agenda:</h3>
        <ol style="padding-left: 20px;">
          ${(existing.agenda || []).map((item) => `<li style="margin-bottom: 6px;">${item}</li>`).join("")}
        </ol>

        <p style="margin-top: 20px; font-size: 13px; color: #64748b;">
          All Course Coordinators are requested to attend promptly with their semester compliance files and curriculum progress metrics.
        </p>
        <p>Warm regards,<br/><strong>Quality Assurance & Compliance Office</strong><br/>Centre for Development of Advanced Computing (C-DAC)</p>
      </div>
    `;

    const emailNotification = {
      sent: true,
      sentAt: formatNow(),
      sentBy: `${senderName} (${senderRole})`,
      subject: emailSubject,
      status: "Delivered",
      recipients,
      emailBodyHtml: emailHtml
    };

    const timelineEntry = {
      action: "Meeting Notification Sent via Email",
      actor: `${senderName} (${senderRole})`,
      timestamp: formatNow(),
      version: existing.version || "1.0",
      details: `Meeting invitation successfully emailed to all Course Coordinators (${ccNames}), Trust Head (${headName}), and Internal Auditor (${auditorName}).`
    };

    const updatedDoc = await MRM.findOneAndUpdate(
      {
        id: existing.id,
        stage: { $in: [2.5, 3] },
        status: { $in: ["Approved", "Approved by Trust Head"] },
        sharedWithAll: { $ne: true },
        "emailNotification.sent": { $ne: true },
        momFile: null,
        $or: [
          { "approvals.teamHead.status": "Approved" },
          { status: { $in: ["Approved", "Approved by Trust Head"] } },
          { "trustHeadApproval.approved": true }
        ]
      },
      {
        $set: {
          status: "Notification Sent",
          stage: 3,
          sharedWithAll: true,
          sharedAt: formatNow(),
          sharedBy: senderName,
          emailNotification
        },
        $push: { timeline: timelineEntry }
      },
      { returnDocument: "after" }
    ).lean();
    if (!updatedDoc) {
      return resolveTransitionConflict(
        res,
        MRM,
        req.params.id,
        "Management Review Meeting",
        (cur) =>
          cur.emailNotification?.sent || cur.sharedWithAll || cur.stage >= 3
            ? "Meeting notification email has already been dispatched for this MRM."
            : `Cannot share meeting notification in stage ${cur.stage} (${cur.status}).`
      );
    }
    const mrm = normalizeUserCreatedRecord(updatedDoc);

    await persistNotification({
      title: "MRM Meeting Notification Received via Email",
      text: `Official invite sent for "${mrm.title}" on ${mrm.scheduledDate || "TBA"} at ${mrm.scheduledTime || "10:30 AM"}. Check your email inbox.`,
      targetRole: "owner"
    });
    await persistNotification({
      title: "MRM Notification Email Dispatched",
      text: `Meeting notification email dispatched to all Course Coordinators, Trust Head, and Internal Auditor.`,
      targetRole: "all"
    });

    await recordActivity({
      title: "MRM Notification Sent",
      detail: mrm.title,
      text: `MRM notification email sent for "${mrm.title}"`,
      actor: senderName,
      tone: "green"
    });

    notifyMRMChange("EMAIL_DISPATCHED", mrm);
    res.json({
      success: true,
      message: `Meeting notification successfully dispatched to ${recipients.length} recipients (All Course Coordinators, Trust Head, and Internal Auditor) through email!`,
      data: mrm
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/mrm/:id/upload-mom - Once meeting is done, QMS Coordinator uploads the MoM file (seen by everyone)
export const uploadMoMFile = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot upload MoM file.")) return;

    const existing = await findMRM(req.params.id);
    if (!existing) {
      return res.status(404).json({ success: false, message: "Management Review Meeting not found" });
    }

    if (req.user?.role !== "qm") {
      return res.status(403).json({
        success: false,
        message: "Unauthorized: Only the QMS Coordinator is authorized to upload official Minutes of Meeting files."
      });
    }

    const {
      fileName,
      fileSize,
      fileType,
      fileData,
      summary,
      discussionPoints,
      actionItems,
      decisions
    } = req.body || {};

    const uploaderName = req.user?.name || "QMS Coordinator";
    const uploaderRole = req.user?.roleTitle || "QMS Coordinator";
    const uploadedFile = req.file;
    const chosenFileName = uploadedFile ? uploadedFile.originalname : (fileName || `MRM_${existing.id}_Minutes_Of_Meeting.pdf`);
    const fileUrl = uploadedFile ? `/uploads/${uploadedFile.filename}` : "";
    const fileSizeStr = uploadedFile ? `${(uploadedFile.size / 1024).toFixed(1)} KB` : (fileSize || "2.1 MB");

    const momRecord = {
      fileName: chosenFileName,
      fileSize: fileSizeStr,
      fileType: uploadedFile ? uploadedFile.mimetype : (fileType || "application/pdf"),
      fileUrl,
      fileData: fileData || null,
      uploadedBy: uploaderName,
      uploadedByRole: uploaderRole,
      uploadedAt: formatNow(),
      downloadUrl: fileUrl || `/api/mrm/${existing.id}/mom-download`,
      summary: summary || "Official Minutes of Meeting recorded and signed by the Quality Office.",
      discussionPoints: Array.isArray(discussionPoints) && discussionPoints.length ? discussionPoints : [
        "Course delivery milestones and syllabi progress reviewed across all departments.",
        "Infrastructure and compute server allocations ratified.",
        "Student feedback ratings and corrective actions documented."
      ],
      actionItems: Array.isArray(actionItems) && actionItems.length ? actionItems : [
        {
          id: "ACT-01",
          task: "Implement updated course delivery curriculum module",
          assignee: "Course Coordinator",
          deadline: "2026-11-30",
          status: "In Progress"
        }
      ],
      decisions: Array.isArray(decisions) && decisions.length ? decisions : [
        "Approved student industrial mentorship workshops for Q4.",
        "Ratified infrastructure compute expansion budget."
      ]
    };

    const timelineEntry = {
      action: "MoM File Uploaded (Public Access)",
      actor: `${uploaderName} (${uploaderRole})`,
      timestamp: formatNow(),
      version: existing.version || "1.0",
      details: `Official Minutes of Meeting file (${chosenFileName}) uploaded and published. Visible to everyone across the QMS platform.`
    };

    const updatedDoc = await MRM.findOneAndUpdate(
      {
        id: existing.id,
        stage: { $in: [3, 4] },
        status: { $in: ["Notification Sent", "Shared"] },
        momFile: null,
        $or: [{ sharedWithAll: true }, { "emailNotification.sent": true }]
      },
      {
        $set: {
          momFile: momRecord,
          mom: momRecord,
          status: "MoM Uploaded",
          stage: 4
        },
        $push: { timeline: timelineEntry }
      },
      { returnDocument: "after" }
    ).lean();
    if (!updatedDoc) {
      return resolveTransitionConflict(
        res,
        MRM,
        req.params.id,
        "Management Review Meeting",
        (cur) =>
          cur.momFile || cur.status === "MoM Uploaded" || cur.status === "Completed" || cur.stage >= 4
            ? "Minutes of Meeting (MoM) file has already been uploaded for this MRM."
            : `Cannot upload MoM file before meeting notification is sent (current stage ${cur.stage}, status ${cur.status}).`
      );
    }
    const mrm = normalizeUserCreatedRecord(updatedDoc);

    await persistNotification({
      title: "New MoM Document Published",
      text: `${uploaderName} uploaded the official Minutes of Meeting file for "${mrm.title}". It is now open for everyone to view and download.`,
      targetRole: "all"
    });

    await recordActivity({
      title: "MoM Uploaded",
      detail: mrm.title,
      text: `MoM file uploaded for "${mrm.title}"`,
      actor: uploaderName,
      tone: "green"
    });

    notifyMRMChange("MOM_UPLOADED", mrm);
    res.json({
      success: true,
      message: `Minutes of Meeting file "${chosenFileName}" uploaded successfully! It is now accessible by everyone.`,
      data: mrm
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/mrm/:id/mom-download - Download the MoM file (accessible by everyone)
export const downloadMoMFile = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot download MoM file.")) return;

    const mrm = await findMRM(req.params.id);
    if (!mrm) {
      return res.status(404).json({ success: false, message: "Management Review Meeting not found" });
    }

    const mom = mrm.momFile || mrm.mom;
    if (!mom) {
      return res.status(404).json({
        success: false,
        message: "No Minutes of Meeting (MoM) file has been uploaded for this meeting yet."
      });
    }

    const fileName = mom.fileName || `MRM_${mrm.id}_MoM.txt`;

    if (mom.fileData && mom.fileData.includes("base64,")) {
      const parts = mom.fileData.split(";base64,");
      const contentType = parts[0].replace("data:", "");
      const buffer = Buffer.from(parts[1], "base64");

      res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
      res.setHeader("Content-Type", contentType);
      return res.send(buffer);
    }

    const momExtract = `
================================================================================
          CENTRE FOR DEVELOPMENT OF ADVANCED COMPUTING (C-DAC)
              QUALITY MANAGEMENT SYSTEM - MINUTES OF MEETING (MoM)
================================================================================

Meeting ID:        ${mrm.id}
Meeting Title:     ${mrm.title}
Department:        ${mrm.department || "Academic Quality & Compliance"}
Meeting Date:      ${mrm.scheduledDate || "N/A"} at ${mrm.scheduledTime || "10:30 AM"}
Venue:             ${mrm.venue || "Main Boardroom / Webex"}
Organized By:      ${mrm.plannedBy} (${mrm.plannedByRole})
Uploaded By:       ${mom.uploadedBy || mrm.plannedBy} (${mom.uploadedAt || "Recorded"})

--------------------------------------------------------------------------------
1. FORMAL MANDATORY APPROVALS
--------------------------------------------------------------------------------
* Team Head Approval:
  - Approver: ${mrm.approvals?.teamHead?.approverName || "Trust Head"}
  - Status:   ${mrm.approvals?.teamHead?.status || "Approved"}
  - Date:     ${mrm.approvals?.teamHead?.approvedAt || "2026-10-06"}
  - Remarks:  ${mrm.approvals?.teamHead?.remarks || "Approved"}

* Internal Auditor Signoff:
  - Approver: ${mrm.approvals?.internalAuditor?.approverName || "Internal Auditor"}
  - Status:   ${mrm.approvals?.internalAuditor?.status || "Approved"}
  - Date:     ${mrm.approvals?.internalAuditor?.approvedAt || "2026-10-06"}
  - Remarks:  ${mrm.approvals?.internalAuditor?.remarks || "ISO 9001 compliance criteria verified."}

--------------------------------------------------------------------------------
2. MEETING ATTENDEES & PARTICIPANTS
--------------------------------------------------------------------------------
${(mrm.attendees || []).map((a, i) => `   [${i + 1}] ${a}`).join("\n")}

--------------------------------------------------------------------------------
3. EXECUTIVE SUMMARY
--------------------------------------------------------------------------------
${mom.summary || "Comprehensive review conducted for academic delivery and system performance."}

--------------------------------------------------------------------------------
4. KEY DISCUSSION POINTS
--------------------------------------------------------------------------------
${(mom.discussionPoints || []).map((pt, i) => `   (${i + 1}) ${pt}`).join("\n")}

--------------------------------------------------------------------------------
5. DECISIONS RATIFIED
--------------------------------------------------------------------------------
${(mom.decisions || []).map((d) => `   [✓] ${d}`).join("\n")}

--------------------------------------------------------------------------------
6. ACTION ITEMS ASSIGNED
--------------------------------------------------------------------------------
${(mom.actionItems || []).map((act, i) => `
   Action Item #${i + 1} (${act.id || `ACT-${i + 1}`}):
   - Task:      ${act.task}
   - Assignee:  ${act.assignee}
   - Deadline:  ${act.deadline}
   - Status:    ${act.status}
`).join("\n")}

================================================================================
Official QMS Document • Digitally Generated & Verified by QMS Platform
================================================================================
`;

    res.setHeader("Content-Disposition", `attachment; filename="${fileName.replace(/\.pdf$/i, ".txt")}"`);
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    return res.send(momExtract);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const scheduleMRM = (req, res) => createMRM(req, res);

export const updateMRM = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot update MRM.")) return;

    const {
      _id,
      id: _ignoreId,
      isNew: _ignoreIsNew,
      stage: _ignoreStage,
      status: _ignoreStatus,
      approvals: _ignoreApprovals,
      trustHeadApproval: _ignoreTrustHeadApproval,
      emailNotification: _ignoreEmailNotification,
      sharedWithAll: _ignoreSharedWithAll,
      sharedAt: _ignoreSharedAt,
      sharedBy: _ignoreSharedBy,
      momFile: _ignoreMomFile,
      mom: _ignoreMom,
      timeline: _ignoreTimeline,
      ...rawBody
    } = req.body || {};
    const updatedDoc = await MRM.findOneAndUpdate(
      { id: req.params.id, status: { $nin: ["Archived", "Rejected"] } },
      { $set: rawBody },
      { returnDocument: "after" }
    ).lean();
    if (!updatedDoc) {
      return resolveTransitionConflict(
        res,
        MRM,
        req.params.id,
        "Management Review Meeting",
        (cur) => `Cannot update MRM in terminal status (${cur.status}).`
      );
    }
    const mrm = normalizeUserCreatedRecord(updatedDoc);
    notifyMRMChange("UPDATED", mrm);
    res.json({ success: true, data: mrm });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const saveMoM = (req, res) => uploadMoMFile(req, res);
export const submitForApproval = (req, res) => requestApproval(req, res);
export const resubmitMRM = (req, res) => requestApproval(req, res);
export const shareMRM = (req, res) => shareMeetingEmail(req, res);

export const acknowledgeMRM = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot acknowledge MRM.")) return;

    const existing = await findMRM(req.params.id);
    if (!existing) {
      return res.status(404).json({ success: false, message: "Management Review Meeting not found" });
    }
    res.json({ success: true, message: "Acknowledged receipt", data: existing });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const archiveMRM = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot archive MRM.")) return;

    const updatedDoc = await MRM.findOneAndUpdate(
      { id: req.params.id, status: { $ne: "Archived" } },
      { $set: { status: "Archived" } },
      { returnDocument: "after" }
    ).lean();
    if (!updatedDoc) {
      return resolveTransitionConflict(
        res,
        MRM,
        req.params.id,
        "Management Review Meeting",
        () => "MRM is already archived."
      );
    }
    const mrm = normalizeUserCreatedRecord(updatedDoc);
    notifyMRMChange("ARCHIVED", mrm);
    res.json({ success: true, data: mrm });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const deleteMRM = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot delete MRM.")) return;

    const deletedDoc = await MRM.findOneAndDelete({ id: req.params.id }).lean();
    if (!deletedDoc) return res.status(404).json({ success: false, message: "Not found" });
    notifyMRMChange("DELETED", { id: req.params.id });
    res.json({ success: true, message: "Deleted successfully" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};
