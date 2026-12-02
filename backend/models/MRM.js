import mongoose from "mongoose";
import { applyUserCreatedFlagCompat } from "../utils/schemaHelpers.js";

const mrmSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    title: { type: String, required: true },
    description: { type: String },
    version: { type: String, default: "1.0" },
    versionHistory: [{ type: mongoose.Schema.Types.Mixed }],
    status: { type: String, default: "Scheduled" },
    stage: { type: Number, default: 1 },
    process: { type: String },
    targetMonth: { type: String },
    scheduledDate: { type: String, default: null },
    scheduledTime: { type: String, default: "10:30 AM" },
    isUserCreated: { type: Boolean, default: false },
    venue: { type: String, default: "Executive Boardroom & Virtual Conference" },
    plannedBy: { type: String, default: "QMS Coordinator" },
    plannedByRole: { type: String, default: "QMS Coordinator" },
    department: { type: String, default: "Quality Assurance & Compliance" },
    chairperson: { type: String, default: "Trust Head" },
    coordinator: { type: String, default: "QMS Coordinator" },
    approvalStatus: { type: String, default: "Pending" },
    agenda: [{ type: String }],
    attendees: [{ type: mongoose.Schema.Types.Mixed }],
    approvals: { type: mongoose.Schema.Types.Mixed },
    trustHeadApproval: { type: mongoose.Schema.Types.Mixed, default: null },
    sharedWithAll: { type: Boolean, default: false },
    sharedAt: { type: String, default: null },
    sharedBy: { type: String, default: null },
    sharedVersion: { type: String, default: null },
    recipients: [{ type: String }],
    acknowledgements: [{ type: mongoose.Schema.Types.Mixed }],
    emailNotification: { type: mongoose.Schema.Types.Mixed },
    mom: { type: mongoose.Schema.Types.Mixed, default: null },
    momFile: { type: mongoose.Schema.Types.Mixed, default: null },
    momFileUrl: { type: String, default: "" },
    momFileName: { type: String, default: "" },
    momFileSize: { type: String, default: "" },
    timeline: [{ type: mongoose.Schema.Types.Mixed }],
    createdBy: { type: String, default: "" },
    updatedBy: { type: String, default: "" },
    isArchived: { type: Boolean, default: false },
    archivedAt: { type: Date, default: null },
    archivedBy: { type: String, default: "" }
  },
  { timestamps: true }
);

applyUserCreatedFlagCompat(mrmSchema);

mrmSchema.index({ stage: 1, status: 1 });
mrmSchema.index({ isArchived: 1, createdAt: -1 });

export const MRM = mongoose.models.MRM || mongoose.model("MRM", mrmSchema);
export default MRM;
