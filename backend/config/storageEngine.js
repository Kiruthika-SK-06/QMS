import mongoose from "mongoose";
import { broadcastRealtimeEvent } from "../utils/realtime.js";
import { generateEventId } from "../utils/idGenerator.js";

const createDbUnavailableError = (collectionName = "database") => {
  const err = new Error(`Database connection unavailable. Cannot persist '${collectionName}'.`);
  err.statusCode = 503;
  return err;
};

// Retained as harmless no-ops for backward compatibility; JSON/file stores are no longer authoritative.
export const initPersistentStore = () => {};
export const saveCollectionToDisk = () => {};
export const syncAllToMongoDB = async () => {};

// Save / upsert item strictly in MongoDB
export const saveItem = async (collectionName, item, MongooseModel = null) => {
  if (!item) return item;
  if (mongoose.connection.readyState !== 1 || !MongooseModel) {
    throw createDbUnavailableError(collectionName);
  }

  const query = item.id ? { id: item.id } : item._id ? { _id: item._id } : null;
  if (query) {
    const saved = await MongooseModel.findOneAndUpdate(query, item, {
      upsert: true,
      returnDocument: "after"
    }).lean();
    return saved || item;
  }

  const created = await MongooseModel.create(item);
  return created.toObject ? created.toObject() : created;
};

// Update item strictly in MongoDB
export const updateItem = async (collectionName, idKey, idVal, updates, MongooseModel = null) => {
  if (mongoose.connection.readyState !== 1 || !MongooseModel) {
    throw createDbUnavailableError(collectionName);
  }

  const updated = await MongooseModel.findOneAndUpdate(
    { [idKey]: idVal },
    { $set: updates },
    { returnDocument: "after" }
  ).lean();
  return updated;
};

// Delete item strictly in MongoDB
export const deleteItem = async (collectionName, idKey, idVal, MongooseModel = null) => {
  if (mongoose.connection.readyState !== 1 || !MongooseModel) {
    throw createDbUnavailableError(collectionName);
  }

  const deleted = await MongooseModel.findOneAndDelete({ [idKey]: idVal }).lean();
  return deleted;
};

// Centralized activity and audit trail recorder (MongoDB authoritative)
export const recordActivity = async (entry) => {
  const activityData = {
    id: entry.id || generateEventId("ACT"),
    title: entry.title || "User Action",
    text: entry.text || entry.action || "System Function Performed",
    detail: entry.detail || entry.details || "",
    actor: entry.actor || "User",
    role: entry.role || "user",
    tone: entry.tone || "blue",
    time: "Just now",
    timestamp: entry.timestamp || new Date().toISOString()
  };

  if (mongoose.connection.readyState === 1) {
    try {
      const ActivityModel = mongoose.models.Activity;
      if (ActivityModel) {
        const created = await ActivityModel.create(activityData);
        const obj = created.toObject ? created.toObject() : activityData;
        broadcastRealtimeEvent("ACTIVITY_LOGGED", obj);
        return obj;
      }
    } catch (err) {
      console.warn("Failed recording activity to MongoDB:", err.message);
    }
  }

  return activityData;
};
