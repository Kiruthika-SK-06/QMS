import mongoose from "mongoose";
import { User, Document, Process, MRM, Audit, ExternalAudit, Activity, Task } from "../models/index.js";
import { dummyUsers } from "../data/users.js";
import { documentsData } from "../data/documents.js";
import { processesData } from "../data/processes.js";
import { mrmData } from "../data/mrm.js";
import { auditData } from "../data/audits.js";
import { activitiesData } from "../data/activities.js";
import { tasksData } from "../data/tasks.js";
import { externalAuditData } from "../data/externalAudit.js";
import { computeAllProgressDatasets } from "../utils/progressCalculator.js";

// Helper: load full datasets from DB or fallback
const loadQMSData = async () => {
  let users = dummyUsers;
  let docs = documentsData;
  let tasks = tasksData || [];
  let mrms = mrmData;
  let procs = processesData;
  let audits = auditData;
  let extAudits = externalAuditData || [];
  let acts = activitiesData;

  if (mongoose.connection.readyState === 1) {
    try {
      const [
        dbUsers,
        dbDocs,
        dbTasks,
        dbMrms,
        dbProcs,
        dbAudits,
        dbExtAudits,
        dbActs
      ] = await Promise.all([
        User.find({}).select("-password -__v").lean(),
        Document.find({}).lean(),
        Task.find({}).lean(),
        MRM.find({}).lean(),
        Process.find({}).lean(),
        Audit.find({}).lean(),
        ExternalAudit.find({}).lean(),
        Activity.find({}).sort({ createdAt: -1 }).limit(10).lean()
      ]);

      if (dbUsers?.length > 0) users = dbUsers;
      if (dbDocs?.length > 0) docs = dbDocs;
      if (dbTasks?.length > 0) tasks = dbTasks;
      if (dbMrms?.length > 0) mrms = dbMrms;
      if (dbProcs?.length > 0) procs = dbProcs;
      if (dbAudits?.length > 0) audits = dbAudits;
      if (dbExtAudits?.length > 0) extAudits = dbExtAudits;
      if (dbActs?.length > 0) acts = dbActs;
    } catch (err) {
      console.warn("loadQMSData DB error, using synchronized fallback dataset:", err.message);
    }
  }

  return { users, docs, tasks, mrms, procs, audits, extAudits, acts };
};

// GET /api/dashboard/progress
export const getDynamicProgress = async (req, res) => {
  try {
    const { mrms, audits, extAudits, procs, docs, tasks } = await loadQMSData();
    const datasets = computeAllProgressDatasets({
      mrms,
      audits,
      externalAudits: extAudits,
      processes: procs,
      documents: docs,
      tasks
    });

    const period = req.query.period || "This Month";
    const selected = datasets[period] || datasets["This Month"];

    return res.status(200).json({
      success: true,
      selectedPeriod: period,
      dataset: selected,
      datasets
    });
  } catch (error) {
    console.error("getDynamicProgress error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to calculate dynamic progress",
      error: error.message
    });
  }
};

// GET /api/dashboard/stats
export const getDashboardStats = async (req, res) => {
  try {
    const { users, docs, tasks, mrms, procs, audits, extAudits, acts } = await loadQMSData();

    const pendingApprovals = docs.filter((d) =>
      ["Under Review", "Changes Requested", "Draft", "Pending Approval"].includes(d.status)
    ).length;
    const approvedDocuments = docs.filter((d) =>
      ["Approved", "Current", "Active"].includes(d.status)
    ).length;
    const rejectedDocuments = docs.filter((d) =>
      ["Rejected", "Obsolete"].includes(d.status)
    ).length;
    const upcomingMRMs = mrms.filter((m) =>
      ["Scheduled", "Notification Sent", "In Progress"].includes(m.status)
    ).length;

    // Compute dynamic wave datasets from all QMS modules
    const allWaveDatasets = computeAllProgressDatasets({
      mrms,
      audits,
      externalAudits: extAudits,
      processes: procs,
      documents: docs,
      tasks
    });

    const waveData = allWaveDatasets["This Month"];

    const stats = {
      totalUsers: users.length,
      totalDocuments: docs.length,
      pendingApprovals,
      approvedDocuments,
      rejectedDocuments,
      upcomingMRMs,
      totalProcesses: procs.length,
      totalAudits: audits.length + extAudits.length,
      complianceRate: parseInt(waveData.primaryMetric) || 89
    };

    return res.status(200).json({
      success: true,
      stats,
      waveData,
      allWaveDatasets,
      recentActivities: acts.slice(0, 10)
    });
  } catch (error) {
    console.error("getDashboardStats error:", error);
    return res.status(500).json({
      success: false,
      message: "Failed to calculate dashboard statistics",
      error: error.message
    });
  }
};

export default { getDashboardStats, getDynamicProgress };
