import crypto from "crypto";
import mongoose from "mongoose";
import { Counter } from "../models/Counter.js";
import { Audit } from "../models/Audit.js";
import { Document } from "../models/Document.js";
import { Employee } from "../models/Employee.js";
import { ExternalAudit } from "../models/ExternalAudit.js";
import { MRM } from "../models/MRM.js";
import { Process } from "../models/Process.js";
import { Task } from "../models/Task.js";
import { User } from "../models/User.js";

const createServiceUnavailableError = (message) => {
  const err = new Error(message);
  err.statusCode = 503;
  return err;
};

const ensureConnected = () => {
  if (mongoose.connection.readyState !== 1) {
    throw createServiceUnavailableError(
      "Database connection unavailable for atomic ID allocation."
    );
  }
};

const escapeRegex = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Computes the maximum numeric suffix across existing records in MongoDB
 * matching a given prefix regex (e.g. /^DOC-(\d+)$/i).
 */
async function findMaxExistingSuffix(Model, field, regex) {
  if (!Model || !regex) return 0;
  const docs = await Model.find({ [field]: regex }, { [field]: 1, _id: 0 }).lean();
  let maxSeq = 0;
  for (const doc of docs) {
    const val = String(doc?.[field] || "");
    const match = val.match(regex);
    if (match && match[1]) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isSafeInteger(parsed) && parsed > maxSeq) {
        maxSeq = parsed;
      }
    }
  }
  return maxSeq;
}

/**
 * Ensures a counter document exists and is initialized at least up to maxExisting.
 * Safe under simultaneous cold initialization across independent serverless instances.
 */
async function ensureCounterInitialized(counterKey, Model, { field = "id", regex = null } = {}) {
  const existing = await Counter.findById(counterKey).lean();
  if (existing && Number.isSafeInteger(existing.seq)) {
    return;
  }

  const maxExisting = await findMaxExistingSuffix(Model, field, regex);
  try {
    await Counter.updateOne(
      { _id: counterKey },
      { $max: { seq: maxExisting } },
      { upsert: true }
    );
  } catch (err) {
    if (err?.code === 11000) {
      // Another instance inserted the counter concurrently; apply $max safely
      await Counter.updateOne(
        { _id: counterKey },
        { $max: { seq: maxExisting } }
      );
    } else {
      throw err;
    }
  }
}

/**
 * Atomically advances a named counter in MongoDB (`$inc: { seq: 1 }`).
 * Never reuses allocated sequence numbers even if a subsequent write fails.
 */
export async function getNextSequence(counterKey, Model, { field = "id", regex = null } = {}) {
  ensureConnected();
  await ensureCounterInitialized(counterKey, Model, { field, regex });

  const updated = await Counter.findOneAndUpdate(
    { _id: counterKey },
    { $inc: { seq: 1 } },
    { returnDocument: "after" }
  ).lean();

  if (!updated || !Number.isSafeInteger(updated.seq)) {
    throw new Error(`Failed to allocate atomic sequence for counter '${counterKey}'.`);
  }

  return updated.seq;
}

/**
 * Advances a counter to at least an explicitly supplied numeric ID so future
 * generated IDs never collide with manual IDs.
 */
export async function advanceCounterAboveExplicitId(
  counterKey,
  explicitValue,
  Model,
  { field = "id", regex = null } = {}
) {
  if (!explicitValue || !regex) return;
  const match = String(explicitValue).trim().match(regex);
  if (!match || !match[1]) return;

  const num = Number.parseInt(match[1], 10);
  if (!Number.isSafeInteger(num) || num <= 0) return;

  ensureConnected();
  await ensureCounterInitialized(counterKey, Model, { field, regex });

  try {
    await Counter.updateOne(
      { _id: counterKey },
      { $max: { seq: num } },
      { upsert: true }
    );
  } catch (err) {
    if (err?.code === 11000) {
      await Counter.updateOne({ _id: counterKey }, { $max: { seq: num } });
    } else {
      throw err;
    }
  }
}

async function generateFormattedId({
  counterKey,
  prefix,
  Model,
  field = "id",
  pad = 3
}) {
  const regex = new RegExp(`^${escapeRegex(prefix)}(\\d+)$`);
  const seq = await getNextSequence(counterKey, Model, { field, regex });
  return `${prefix}${String(seq).padStart(pad, "0")}`;
}

export const generateDocumentId = () =>
  generateFormattedId({ counterKey: "DOC", prefix: "DOC-", Model: Document, pad: 3 });

export const generateTaskId = () =>
  generateFormattedId({ counterKey: "TASK", prefix: "TASK-", Model: Task, pad: 3 });

export const generateProcessId = () =>
  generateFormattedId({ counterKey: "PROC", prefix: "PROC-", Model: Process, pad: 3 });

export const generateUserId = () =>
  generateFormattedId({ counterKey: "USR", prefix: "USR-", Model: User, pad: 3 });

export const generateBootstrapUserId = () =>
  generateFormattedId({
    counterKey: "USR-BOOTSTRAP",
    prefix: "USR-BOOTSTRAP-",
    Model: User,
    pad: 3
  });

export const generateEmployeeId = () =>
  generateFormattedId({ counterKey: "EMP", prefix: "EMP-", Model: Employee, pad: 3 });

export const generateEmployeeCode = () =>
  generateFormattedId({
    counterKey: "CDAC",
    prefix: "CDAC-",
    Model: Employee,
    field: "employeeId",
    pad: 3
  });

export const generateMRMId = (year = new Date().getFullYear()) =>
  generateFormattedId({
    counterKey: `MRM-${year}`,
    prefix: `MRM-${year}-`,
    Model: MRM,
    pad: 3
  });

export const generateAuditId = (year = new Date().getFullYear()) =>
  generateFormattedId({
    counterKey: `IA-${year}`,
    prefix: `IA-${year}-`,
    Model: Audit,
    pad: 3
  });

export const generateExternalAuditId = (year = new Date().getFullYear()) =>
  generateFormattedId({
    counterKey: `EA-${year}`,
    prefix: `EA-${year}-`,
    Model: ExternalAudit,
    pad: 3
  });

/**
 * Collision-free UUID-based identifier for audit logs, activities, and notifications.
 */
export const generateEventId = (prefix = "EVT") => `${prefix}-${crypto.randomUUID()}`;

export const isDuplicateKeyError = (err) =>
  err?.code === 11000 || (typeof err?.message === "string" && err.message.includes("E11000"));

/**
 * Acquires a short-lived mutual-exclusion claim in the `counters` collection
 * using its built-in unique `_id` index (zero schema/index migration on target collections).
 * Returns true when acquired; throws a 409 error if a concurrent claim is active.
 */
export async function acquireUniqueClaim(scope, value, ttlMs = 30000) {
  if (!value) return false;
  ensureConnected();
  const lockId = `CLAIM:${scope}:${value}`;

  try {
    await Counter.create({ _id: lockId, seq: 1 });
    return true;
  } catch (err) {
    if (!isDuplicateKeyError(err)) throw err;

    // Check whether the existing claim is stale from an interrupted process
    const existing = await Counter.findById(lockId).lean();
    const updatedAtMs = existing?.updatedAt ? new Date(existing.updatedAt).getTime() : Date.now();
    if (existing && Date.now() - updatedAtMs > ttlMs) {
      const reclaimed = await Counter.findOneAndUpdate(
        { _id: lockId, updatedAt: existing.updatedAt },
        { $inc: { seq: 1 } },
        { returnDocument: "after" }
      ).lean();
      if (reclaimed) return true;
    }

    const conflictErr = new Error(`Identifier '${value}' is already being created by a concurrent request.`);
    conflictErr.statusCode = 409;
    throw conflictErr;
  }
}

export async function releaseUniqueClaim(scope, value) {
  if (!value || mongoose.connection.readyState !== 1) return;
  try {
    await Counter.deleteOne({ _id: `CLAIM:${scope}:${value}` });
  } catch {
    // Non-fatal cleanup; stale claim recovers automatically after ttlMs
  }
}

export default {
  getNextSequence,
  advanceCounterAboveExplicitId,
  generateDocumentId,
  generateTaskId,
  generateProcessId,
  generateUserId,
  generateBootstrapUserId,
  generateEmployeeId,
  generateEmployeeCode,
  generateMRMId,
  generateAuditId,
  generateExternalAuditId,
  generateEventId,
  isDuplicateKeyError,
  acquireUniqueClaim,
  releaseUniqueClaim
};
