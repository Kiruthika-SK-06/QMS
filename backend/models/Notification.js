import mongoose from "mongoose";

const notificationSchema = new mongoose.Schema(
  {
    id: { type: mongoose.Schema.Types.Mixed, required: true, unique: true },
    title: { type: String, required: true },
    text: { type: String },
    message: { type: String },
    time: { type: String },
    targetRole: { type: String, default: "all" },
    role: { type: String, default: "all" },
    read: { type: Boolean, default: false },
    link: { type: String, default: "" },
    createdAt: { type: String, default: () => new Date().toISOString() },
    timestamp: { type: String, default: () => new Date().toISOString() },
    type: { type: String, default: "info" }
  },
  { timestamps: true }
);

notificationSchema.index({ targetRole: 1, read: 1, createdAt: -1 });
notificationSchema.index({ role: 1, read: 1 });

notificationSchema.pre("validate", async function () {
  if (!this.text && this.message) this.text = this.message;
  if (!this.message && this.text) this.message = this.text;
  if (this.isModified("targetRole") && !this.isModified("role")) {
    this.role = this.targetRole;
  } else if (this.isModified("role") && !this.isModified("targetRole")) {
    this.targetRole = this.role;
  } else {
    if (!this.targetRole && this.role) this.targetRole = this.role;
    if (!this.role && this.targetRole) this.role = this.targetRole;
  }
});

export const Notification = mongoose.models.Notification || mongoose.model("Notification", notificationSchema);
export default Notification;
