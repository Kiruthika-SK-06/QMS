import mongoose from "mongoose";
import { Process } from "../models/Process.js";
import { Document } from "../models/Document.js";
import { Task } from "../models/Task.js";
import { Employee } from "../models/Employee.js";
import { recordActivity } from "../config/storageEngine.js";
import { requireDbConnection } from "../config/db.js";
import { generateProcessId, advanceCounterAboveExplicitId, isDuplicateKeyError } from "../utils/idGenerator.js";

// Dynamic recalculation of process document, employee and task counts strictly from MongoDB
export const getEnrichedProcesses = async () => {
  if (mongoose.connection.readyState !== 1) {
    const err = new Error("Database connection unavailable. Cannot load processes.");
    err.statusCode = 503;
    throw err;
  }

  const processes = await Process.find({}).lean();
  const enriched = await Promise.all(
    processes.map(async (proc) => {
      const [docCount, empCount, activeTasks, completedTasks] = await Promise.all([
        Document.countDocuments({ process: proc.name }),
        Employee.countDocuments({ process: proc.name }),
        Task.countDocuments({ process: proc.name, status: { $ne: "Completed" } }),
        Task.countDocuments({ process: proc.name, status: "Completed" })
      ]);

      const totalTasks = activeTasks + completedTasks;
      const calculatedProgress = totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : (proc.progress || 0);

      return {
        ...proc,
        documents: docCount,
        employees: empCount,
        active: activeTasks,
        completed: completedTasks,
        progress: calculatedProgress
      };
    })
  );
  return enriched;
};

// GET /api/processes
export const getAllProcesses = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot fetch processes.")) return;

    const enriched = await getEnrichedProcesses();
    res.json({
      success: true,
      count: enriched.length,
      processes: enriched
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

// POST /api/processes (Create process in database & log activity)
export const createProcess = async (req, res) => {
  try {
    const { id: requestedId, name, owner, description, target } = req.body;
    if (!name || !owner) {
      return res.status(400).json({ success: false, message: "Process name and owner are required" });
    }

    if (!requireDbConnection(res, "Database connection unavailable. Cannot create process.")) return;

    const explicitId = typeof requestedId === "string" ? requestedId.trim() : "";
    if (explicitId) {
      const existsInDb = await Process.exists({ id: explicitId });
      if (existsInDb) {
        return res.status(409).json({ success: false, message: `Process with ID '${explicitId}' already exists.` });
      }
    }

    const processId = explicitId || (await generateProcessId());
    const newProcessData = {
      id: processId,
      name: name.trim(),
      owner: owner.trim(),
      employees: 0,
      active: 0,
      completed: 0,
      pending: 0,
      documents: 0,
      status: "Active",
      progress: 0,
      target: target || "30 Nov 2026",
      description: description || "Controlled QMS business process"
    };

    const createdProc = await Process.create(newProcessData);
    if (explicitId) {
      await advanceCounterAboveExplicitId("PROC", explicitId, Process, { regex: /^PROC-(\d+)$/ });
    }
    const createdObj = createdProc.toObject();

    await recordActivity({
      title: "Process Governance",
      text: `Process '${name}' (${createdObj.id}) created under owner ${owner}`,
      detail: `Target completion: ${createdObj.target} | Description: ${description || "QMS process"}`,
      actor: req.user?.name || "Admin",
      tone: "green"
    });

    res.status(201).json({ success: true, message: "Process created and stored in database successfully", process: createdObj });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      return res.status(409).json({ success: false, message: "Process ID already exists." });
    }
    const code = error.statusCode || (error.name === "ValidationError" ? 400 : 500);
    res.status(code).json({ success: false, message: error.message });
  }
};

// GET /api/processes/head-overview
export const getHeadOverview = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot fetch process overview.")) return;

    const [enriched, totalDocuments, totalTasks, totalEmployees] = await Promise.all([
      getEnrichedProcesses(),
      Document.countDocuments(),
      Task.countDocuments(),
      Employee.countDocuments()
    ]);

    const totalProcesses = enriched.length;
    const completedProcesses = enriched.filter((p) => p.status === "Completed").length;
    const inProgressProcesses = enriched.filter((p) => p.status === "In Progress" || p.status === "Active").length;
    const pendingProcesses = enriched.filter((p) => p.status === "Pending").length;

    const overallProgress = totalProcesses > 0
      ? Math.round(enriched.reduce((total, p) => total + (p.progress || 0), 0) / totalProcesses)
      : 0;

    const stats = {
      totalProcesses,
      completedProcesses,
      inProgressProcesses,
      pendingProcesses,
      overallProgress,
      totalDocuments,
      totalTasks,
      totalEmployees
    };

    const timelineData = enriched.map((p, idx) => ({
      date: `P${idx + 1}`,
      title: p.name,
      description: `Process owned by ${p.owner} - ${p.status}`,
      status: p.status === "Completed" ? "completed" : p.status === "Active" || p.status === "In Progress" ? "active" : "upcoming"
    }));

    res.json({
      success: true,
      stats,
      processData: enriched,
      timelineData
    });
  } catch (error) {
    res.status(error.statusCode || 500).json({ success: false, message: error.message });
  }
};

export default {
  getAllProcesses,
  createProcess,
  getHeadOverview,
  getEnrichedProcesses
};
