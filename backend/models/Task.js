import mongoose from "mongoose";

const taskSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    title: { type: String, required: true },
    name: { type: String },
    description: { type: String },
    employee: { type: String, required: true },
    assignedTo: { type: String },
    assignedBy: { type: String },
    process: { type: String },
    document: { type: String },
    assigned: { type: String },
    due: { type: String },
    dueDate: { type: String },
    priority: { type: String, default: "Medium" },
    status: { type: String, default: "Pending" },
    stage: { type: Number, default: 1 },
    remarks: { type: String, default: "" },
    category: { type: String, default: "General" },
    createdBy: { type: String, default: "" },
    updatedBy: { type: String, default: "" },
    isArchived: { type: Boolean, default: false },
    archivedAt: { type: Date, default: null },
    archivedBy: { type: String, default: "" }
  },
  { timestamps: true }
);

taskSchema.index({ process: 1, status: 1 });
taskSchema.index({ employee: 1 });
taskSchema.index({ assignedTo: 1 });
taskSchema.index({ isArchived: 1, createdAt: -1 });

const createTaskValidationError = (docOrModel, message) => {
  const err = new mongoose.Error.ValidationError(docOrModel || undefined);
  err.addError(
    "name",
    new mongoose.Error.ValidatorError({
      path: "name",
      message
    })
  );
  return err;
};

// Pre-validate synchronization hook so title/name, assignedTo/employee and due/dueDate aliases stay consistent
taskSchema.pre("validate", async function () {
  const titleProvided = typeof this.title === "string" && this.title.trim().length > 0;
  const nameProvided = typeof this.name === "string" && this.name.trim().length > 0;
  const titleModified = this.isModified("title");
  const nameModified = this.isModified("name");

  if (this.$isNew || (titleModified && nameModified)) {
    if (titleProvided && nameProvided && this.title.trim() !== this.name.trim()) {
      throw createTaskValidationError(
        this,
        "Conflicting Task 'title' and 'name' values provided. Both fields must match."
      );
    }
    if (titleProvided && !nameProvided) {
      this.name = this.title;
    } else if (nameProvided && !titleProvided) {
      this.title = this.name;
    }
  } else if (titleModified && !nameModified) {
    if (!titleProvided) {
      throw createTaskValidationError(this, "Task 'title' cannot be empty.");
    }
    this.name = this.title;
  } else if (nameModified && !titleModified) {
    if (!nameProvided) {
      throw createTaskValidationError(this, "Task 'name' cannot be empty.");
    }
    this.title = this.name;
  } else {
    if (titleProvided && !nameProvided) this.name = this.title;
    if (nameProvided && !titleProvided) this.title = this.name;
  }

  if (!this.assignedTo && this.employee) this.assignedTo = this.employee;
  if (!this.employee && this.assignedTo) this.employee = this.assignedTo;
  if (!this.dueDate && this.due) this.dueDate = this.due;
  if (!this.due && this.dueDate) this.due = this.dueDate;
});

// Synchronize and validate title/name consistency on query updates as well
taskSchema.pre(["findOneAndUpdate", "updateOne", "updateMany"], async function () {
  const update = this.getUpdate();
  if (!update || Array.isArray(update)) return;

  const hasSetObj = Boolean(update.$set && typeof update.$set === "object");
  const setTarget = hasSetObj ? update.$set : update;

  const rawTitle =
    update.$set && Object.hasOwn(update.$set, "title")
      ? update.$set.title
      : Object.hasOwn(update, "title")
        ? update.title
        : undefined;
  const rawName =
    update.$set && Object.hasOwn(update.$set, "name")
      ? update.$set.name
      : Object.hasOwn(update, "name")
        ? update.name
        : undefined;

  if (rawTitle !== undefined && rawName !== undefined) {
    const tStr = typeof rawTitle === "string" ? rawTitle.trim() : "";
    const nStr = typeof rawName === "string" ? rawName.trim() : "";
    if (!tStr || !nStr || tStr !== nStr) {
      throw createTaskValidationError(
        null,
        "Conflicting or empty Task 'title' and 'name' values provided in update."
      );
    }
  } else if (rawTitle !== undefined) {
    const tStr = typeof rawTitle === "string" ? rawTitle.trim() : "";
    if (!tStr) {
      throw createTaskValidationError(null, "Task 'title' cannot be empty in update.");
    }
    setTarget.name = rawTitle;
  } else if (rawName !== undefined) {
    const nStr = typeof rawName === "string" ? rawName.trim() : "";
    if (!nStr) {
      throw createTaskValidationError(null, "Task 'name' cannot be empty in update.");
    }
    setTarget.title = rawName;
  }
});

export const Task = mongoose.models.Task || mongoose.model("Task", taskSchema);
export default Task;
