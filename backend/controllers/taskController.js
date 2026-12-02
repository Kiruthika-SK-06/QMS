import mongoose from "mongoose";
import { Task } from "../models/Task.js";
import { broadcastRealtimeEvent } from "../utils/realtime.js";
import { recordActivity } from "../config/storageEngine.js";
import { persistNotification } from "../utils/persistNotification.js";
import { requireDbConnection } from "../config/db.js";
import { generateTaskId, advanceCounterAboveExplicitId, isDuplicateKeyError } from "../utils/idGenerator.js";
import { resolveTransitionConflict } from "../utils/workflowTransitions.js";

const VALID_TASK_STATUSES = ["Pending", "In Progress", "Completed"];

const TASK_ALLOWED_FROM = {
  Pending: ["In Progress"],
  "In Progress": ["Pending", "Completed"],
  Completed: ["Pending", "In Progress"]
};

const logNotification = async (entry) => persistNotification(entry);

// GET /api/tasks
export const getAllTasks = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot fetch tasks.")) return;

    const { employee, process, status } = req.query;
    const filter = {};
    if (employee) {
      filter.$or = [
        { employee: { $regex: employee, $options: "i" } },
        { assignedTo: { $regex: employee, $options: "i" } }
      ];
    }
    if (process && process !== "All") filter.process = { $regex: `^${process}$`, $options: "i" };
    if (status && status !== "All") filter.status = { $regex: `^${status}$`, $options: "i" };

    const tasks = await Task.find(filter).sort({ createdAt: -1 }).lean();
    res.json({
      success: true,
      count: tasks.length,
      tasks
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET /api/tasks/:id
export const getTaskById = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot fetch task.")) return;

    const task = await Task.findOne({ id: req.params.id }).lean();
    if (!task) {
      return res.status(404).json({ success: false, message: "Task not found in database" });
    }

    res.json({ success: true, task });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// POST /api/tasks (Create task in database & log activity)
export const createTask = async (req, res) => {
  try {
    const { id: requestedId, title, name, process, employee, assignedTo, dueDate, deadline, priority, description, stage } = req.body;
    const taskTitle = (title || name || "").trim();

    if (!taskTitle || !process) {
      return res.status(400).json({ success: false, message: "Task title and process are required" });
    }

    if (!requireDbConnection(res, "Database connection unavailable. Cannot create task.")) return;

    const explicitId = typeof requestedId === "string" ? requestedId.trim() : "";
    if (explicitId) {
      const existsInDb = await Task.exists({ id: explicitId });
      if (existsInDb) {
        return res.status(409).json({ success: false, message: `Task with ID '${explicitId}' already exists.` });
      }
    }

    const creatorName = req.user?.name || "Admin";
    const taskId = explicitId || (await generateTaskId());
    const assignee = employee || assignedTo || "Unassigned";

    const newTaskData = {
      id: taskId,
      title: taskTitle,
      name: taskTitle,
      process,
      employee: assignee,
      assignedTo: assignee,
      dueDate: dueDate || deadline || "30 Nov 2026",
      assigned: new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" }),
      due: dueDate || deadline || "30 Nov 2026",
      priority: priority || "Medium",
      status: "In Progress",
      stage: stage || 1,
      description: description || ""
    };

    const createdTask = await Task.create(newTaskData);
    if (explicitId) {
      await advanceCounterAboveExplicitId("TASK", explicitId, Task, { regex: /^TASK-(\d+)$/ });
    }
    const createdObj = createdTask.toObject();

    await recordActivity({
      title: "Task Management",
      text: `Task '${taskTitle}' (${taskId}) created and assigned to ${assignee} in process '${process}'`,
      detail: `Priority: ${priority || "Medium"} | Due: ${newTaskData.due}`,
      actor: creatorName,
      role: req.user?.role || "user",
      tone: "blue"
    });

    await logNotification({
      title: `Task Assigned: ${taskTitle}`,
      text: `You have been assigned task '${taskTitle}' in process '${process}'`,
      targetRole: "all"
    });

    broadcastRealtimeEvent("TASK_CREATED", { action: "CREATED", task: createdObj });

    res.status(201).json({ success: true, message: "Task created and stored in database successfully", task: createdObj });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      return res.status(409).json({ success: false, message: "Task ID already exists." });
    }
    const code = error.statusCode || (error.name === "ValidationError" ? 400 : 500);
    res.status(code).json({ success: false, message: error.message });
  }
};

// PATCH /api/tasks/:id/status (Update task status in database & log activity)
export const updateTaskStatus = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot update task status.")) return;

    const { status, remarks, expectedStatus } = req.body || {};
    if (!status || !VALID_TASK_STATUSES.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid task status '${status}'. Allowed: ${VALID_TASK_STATUSES.join(", ")}`
      });
    }

    const allowedFrom = TASK_ALLOWED_FROM[status] || [];
    if (expectedStatus && !allowedFrom.includes(expectedStatus)) {
      return res.status(409).json({
        success: false,
        message: `Invalid task status transition from '${expectedStatus}' to '${status}'.`
      });
    }

    const updates = { status };
    if (remarks) updates.remarks = remarks;

    const updatedTask = await Task.findOneAndUpdate(
      {
        id: req.params.id,
        status: expectedStatus ? expectedStatus : { $in: allowedFrom }
      },
      { $set: updates },
      { returnDocument: "after" }
    ).lean();

    if (!updatedTask) {
      return resolveTransitionConflict(
        res,
        Task,
        req.params.id,
        "Task",
        (cur) =>
          cur.status === status
            ? `Task is already marked as '${status}'. Duplicate transition rejected.`
            : `Cannot transition task status from '${cur.status}' to '${status}'.`
      );
    }

    await recordActivity({
      title: "Task Management",
      text: `Task '${updatedTask.title || updatedTask.name}' status updated to '${status}'`,
      detail: remarks ? `Remarks: ${remarks}` : `Status transition to ${status}`,
      actor: req.user?.name || "User",
      role: req.user?.role || "user",
      tone: status === "Completed" ? "green" : "blue"
    });

    broadcastRealtimeEvent("TASK_UPDATED", { action: "STATUS_UPDATED", task: updatedTask });

    res.json({ success: true, message: "Task status updated in database successfully", task: updatedTask });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

// PUT /api/tasks/:id
export const updateTask = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot update task.")) return;

    const { title, name, process, employee, assignedTo, dueDate, deadline, priority, status, description } = req.body || {};

    if (status !== undefined && !VALID_TASK_STATUSES.includes(status)) {
      return res.status(400).json({
        success: false,
        message: `Invalid task status '${status}'. Allowed: ${VALID_TASK_STATUSES.join(", ")}`
      });
    }

    const updates = {};
    if (title !== undefined && name !== undefined && title.trim() !== name.trim()) {
      return res.status(400).json({ success: false, message: "Conflicting task title and name values." });
    }
    if (title || name) {
      updates.title = (title || name).trim();
      updates.name = updates.title;
    }
    if (process) updates.process = process.trim();
    if (employee || assignedTo) {
      updates.employee = employee || assignedTo;
      updates.assignedTo = employee || assignedTo;
    }
    if (dueDate || deadline) {
      updates.dueDate = dueDate || deadline;
      updates.due = updates.dueDate;
    }
    if (priority) updates.priority = priority;
    if (status) updates.status = status;
    if (description !== undefined) updates.description = description;

    const filter = { id: req.params.id };
    if (status) {
      filter.status = { $in: [status, ...(TASK_ALLOWED_FROM[status] || [])] };
    }

    const updatedTask = await Task.findOneAndUpdate(
      filter,
      { $set: updates },
      { returnDocument: "after", runValidators: true }
    ).lean();

    if (!updatedTask) {
      return resolveTransitionConflict(
        res,
        Task,
        req.params.id,
        "Task",
        (cur) => `Cannot transition task status from '${cur.status}' to '${status}'.`
      );
    }

    await recordActivity({
      title: "Task Management",
      text: `Task '${updatedTask.title || updatedTask.name}' updated by ${req.user?.name || "User"}`,
      detail: `Updated attributes: ${Object.keys(updates).join(", ")}`,
      actor: req.user?.name || "User",
      tone: "blue"
    });

    broadcastRealtimeEvent("TASK_UPDATED", { action: "UPDATED", task: updatedTask });

    res.json({ success: true, message: "Task updated in database successfully", task: updatedTask });
  } catch (error) {
    const code = error.name === "ValidationError" ? 400 : 500;
    res.status(code).json({ success: false, message: error.message });
  }
};

// DELETE /api/tasks/:id
export const deleteTask = async (req, res) => {
  try {
    if (!requireDbConnection(res, "Database connection unavailable. Cannot delete task.")) return;

    const deletedTask = await Task.findOneAndDelete({ id: req.params.id }).lean();
    if (!deletedTask) {
      return res.status(404).json({ success: false, message: "Task not found in database" });
    }

    await recordActivity({
      title: "Task Management",
      text: `Task '${deletedTask.title || deletedTask.name}' (${deletedTask.id}) was deleted from database`,
      actor: req.user?.name || "Admin",
      tone: "red"
    });

    broadcastRealtimeEvent("TASK_DELETED", { action: "DELETED", id: req.params.id });

    res.json({ success: true, message: "Task deleted from database successfully" });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export default {
  getAllTasks,
  getTaskById,
  createTask,
  updateTaskStatus,
  updateTask,
  deleteTask
};
