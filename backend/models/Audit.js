import mongoose from "mongoose";
import { applyUserCreatedFlagCompat } from "../utils/schemaHelpers.js";

const auditSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    title: { type: String, required: true },
    type: { type: String, default: "Internal Quality Audit" },
    process: { type: String },
    processId: { type: String },
    stage: { type: Number, default: 1 },
    stageLabel: { type: String },
    status: { type: String, default: "Audit Planned & Scheduled" },
    auditDates: {
      startDate: { type: String },
      endDate: { type: String }
    },
    scheduledDate: { type: String },
    date: { type: String },
    startDate: { type: String },
    endDate: { type: String },
    scheduledTime: { type: String },
    venue: { type: String },
    scope: { type: String },
    notes: { type: String, default: "" },
    isUserCreated: { type: Boolean, default: false },
    leadAuditor: { type: mongoose.Schema.Types.Mixed },
    internalAuditor: { type: mongoose.Schema.Types.Mixed },
    internalAuditee: { type: mongoose.Schema.Types.Mixed },
    scheduledBy: { type: mongoose.Schema.Types.Mixed },
    scheduleShared: { type: mongoose.Schema.Types.Mixed, default: null },
    trustHeadConfirmation: { type: mongoose.Schema.Types.Mixed, default: null },
    noticingSheet: { type: mongoose.Schema.Types.Mixed, default: null },
    ncDocs: { type: mongoose.Schema.Types.Mixed, default: null },
    auditeeClosure: { type: mongoose.Schema.Types.Mixed, default: null },
    qmsFinalClosure: { type: mongoose.Schema.Types.Mixed, default: null },
    auditeeReply: { type: mongoose.Schema.Types.Mixed },
    verification: { type: mongoose.Schema.Types.Mixed },
    departments: [{ type: String }],
    checklist: [{ type: mongoose.Schema.Types.Mixed }],
    findings: [{ type: mongoose.Schema.Types.Mixed }],
    correctiveActions: [{ type: mongoose.Schema.Types.Mixed }],
    closedAt: { type: String },
    closedBy: { type: String },
    timeline: [{ type: mongoose.Schema.Types.Mixed }],
    createdBy: { type: String, default: "" },
    updatedBy: { type: String, default: "" },
    isArchived: { type: Boolean, default: false },
    archivedAt: { type: Date, default: null },
    archivedBy: { type: String, default: "" }
  },
  { timestamps: true }
);

applyUserCreatedFlagCompat(auditSchema);

auditSchema.index({ stage: 1, status: 1 });
auditSchema.index({ process: 1 });
auditSchema.index({ isArchived: 1, createdAt: -1 });

export const Audit = mongoose.models.Audit || mongoose.model("Audit", auditSchema);
export default Audit;
