import mongoose from "mongoose";
import { applyUserCreatedFlagCompat } from "../utils/schemaHelpers.js";

const externalAuditSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    title: { type: String, required: true },
    type: { type: String, default: "ISO 9001:2015 External Surveillance Audit" },
    stage: { type: Number, default: 1 },
    status: { type: String, default: "Step 1: Schedule Received via Email" },
    scope: { type: String },
    externalAgency: { type: String, default: "TÜV SÜD South Asia Certification Body" },
    leadAuditor: { type: mongoose.Schema.Types.Mixed },
    targetPeriod: { type: String },
    scheduledDate: { type: String },
    scheduledTime: { type: String },
    venue: { type: String },
    department: { type: String },
    process: { type: String },
    isUserCreated: { type: Boolean, default: false },
    createdAt: { type: mongoose.Schema.Types.Mixed },
    incomingScheduleEmail: { type: mongoose.Schema.Types.Mixed, default: null },
    shareWithStakeholders: { type: mongoose.Schema.Types.Mixed, default: null },
    scheduleShared: { type: mongoose.Schema.Types.Mixed, default: null },
    ncPackage: { type: mongoose.Schema.Types.Mixed, default: null },
    ncDocument: { type: mongoose.Schema.Types.Mixed, default: null },
    ncFileUrl: { type: String, default: "" },
    ncFileName: { type: String, default: "" },
    ncFileSize: { type: String, default: "" },
    coordinatorResolution: { type: mongoose.Schema.Types.Mixed, default: null },
    ncClosure: { type: mongoose.Schema.Types.Mixed, default: null },
    externalAuditorApproval: { type: mongoose.Schema.Types.Mixed, default: null },
    auditorDecision: { type: mongoose.Schema.Types.Mixed, default: null },
    qmsClosure: { type: mongoose.Schema.Types.Mixed, default: null },
    isoCertificate: { type: mongoose.Schema.Types.Mixed, default: null },
    timeline: [{ type: mongoose.Schema.Types.Mixed }],
    createdBy: { type: String, default: "" },
    updatedBy: { type: String, default: "" },
    isArchived: { type: Boolean, default: false },
    archivedAt: { type: Date, default: null },
    archivedBy: { type: String, default: "" }
  },
  { timestamps: true }
);

applyUserCreatedFlagCompat(externalAuditSchema);

externalAuditSchema.index({ stage: 1, status: 1 });
externalAuditSchema.index({ isArchived: 1, createdAt: -1 });

export const ExternalAudit = mongoose.models.ExternalAudit || mongoose.model("ExternalAudit", externalAuditSchema);
export default ExternalAudit;
