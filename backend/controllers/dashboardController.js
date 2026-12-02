import mongoose from "mongoose";
import { User, Document, Process, MRM, Audit, ExternalAudit, Activity, Task } from "../models/index.js";
import { computeAllProgressDatasets } from "../utils/progressCalculator.js";

// Load full authoritative datasets strictly from MongoDB
const loadQMSData = async () => {
  if (mongoose.connection.readyState !== 1) {
    const err = new Error("Database connection unavailable. Cannot calculate dashboard metrics.");
    err.statusCode = 503;
    throw err;
  }

  const [
    users,
    docs,
    tasks,
    mrms,
    procs,
    audits,
    extAudits,
    acts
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
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode === 503 ? error.message : "Failed to calculate dynamic progress",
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
    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode === 503 ? error.message : "Failed to calculate dashboard statistics",
      error: error.message
    });
  }
};
