/**
 * Shared Mongoose schema helpers for Phase 1A compatibility.
 *
 * Keeps Mongoose's internal Document.prototype.isNew / $isNew intact while
 * mapping legacy stored or API-facing `isNew` flags to non-reserved `isUserCreated`.
 */

export const normalizeUserCreatedRecord = (record) => {
  if (!record || typeof record !== "object") return record;
  const resolved = record.isUserCreated === true || record.isNew === true;
  return {
    ...record,
    isUserCreated: resolved,
    isNew: resolved
  };
};

export const mapUserCreatedUpdate = (update) => {
  if (!update || typeof update !== "object") return update;

  const mapContainer = (obj) => {
    if (!obj || typeof obj !== "object") return;
    if (Object.hasOwn(obj, "isNew")) {
      if (obj.isUserCreated === undefined && typeof obj.isNew === "boolean") {
        obj.isUserCreated = obj.isNew;
      }
      delete obj.isNew;
    }
  };

  mapContainer(update);
  mapContainer(update.$set);
  mapContainer(update.$setOnInsert);
  return update;
};

export const applyUserCreatedFlagCompat = (schema) => {
  const serializeTransform = (doc, ret) => {
    if (ret && typeof ret === "object") {
      const legacyFlag =
        doc && doc._doc && typeof doc._doc.isNew === "boolean" ? doc._doc.isNew : undefined;
      const resolved = ret.isUserCreated === true || legacyFlag === true;
      ret.isUserCreated = Boolean(resolved);
      ret.isNew = Boolean(resolved);
    }
    return ret;
  };

  schema.set("toObject", {
    ...(schema.get("toObject") || {}),
    transform: serializeTransform
  });
  schema.set("toJSON", {
    ...(schema.get("toJSON") || {}),
    transform: serializeTransform
  });

  schema.pre(["findOneAndUpdate", "updateOne", "updateMany"], async function () {
    const update = this.getUpdate();
    if (update && !Array.isArray(update)) {
      mapUserCreatedUpdate(update);
    }
  });

  schema.post(["find", "findOne", "findOneAndUpdate"], function (res) {
    if (!res) return;
    const isLean = Boolean(this?.mongooseOptions?.()?.lean);
    if (!isLean) return;

    const applyLean = (item) => {
      if (!item || typeof item !== "object") return;
      const resolved = item.isUserCreated === true || item.isNew === true;
      item.isUserCreated = resolved;
      item.isNew = resolved;
    };

    if (Array.isArray(res)) {
      res.forEach(applyLean);
    } else {
      applyLean(res);
    }
  });
};

export default {
  applyUserCreatedFlagCompat,
  normalizeUserCreatedRecord,
  mapUserCreatedUpdate
};
