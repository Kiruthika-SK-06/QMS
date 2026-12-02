import React, { useState } from "react";
import { AlertCircle, Plus, Save } from "lucide-react";
import Modal from "./Modal";
import { useApp } from "../../context/AppContext";
import CustomSelect from "../common/CustomSelect";
import { formatTaskTitle } from "../../utils/formatters";

export default function TaskModal({ task, onClose, onSave }) {
  const { documents, employees, processes } = useApp();

  const defaultEmployee = employees[0]?.name || "Course Coordinator";
  const defaultProcess = processes[0]?.name || "Course Management";

  const [form, setForm] = useState({
    title: task?.title || "",
    description: task?.description || "",
    employee: task?.employee || defaultEmployee,
    process: task?.process || defaultProcess,
    document: task?.document || "",
    due: task?.due || "30 Sep 2026",
    status: task?.status || "Pending",
    priority: task?.priority || "Medium"
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const update = (key, value) => {
    if (error) setError("");
    setForm((current) => ({ ...current, [key]: value }));
  };

  const handleSubmit = async () => {
    if (saving || !form.title.trim()) return;
    setSaving(true);
    setError("");
    try {
      await onSave(form);
    } catch (err) {
      setError(err?.message || "Failed to save task. Please verify your connection and try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={task ? `Edit Task: ${formatTaskTitle(task.title || task.name)}` : "Assign task"} onClose={onClose}>
      {error && (
        <div
          role="alert"
          style={{
            padding: "10px 14px",
            background: "#fee2e2",
            color: "#991b1b",
            borderRadius: "8px",
            marginBottom: "16px",
            fontSize: "14px",
            display: "flex",
            alignItems: "center",
            gap: "8px"
          }}
        >
          <AlertCircle size={17} style={{ flexShrink: 0 }} />
          <span>{error}</span>
        </div>
      )}

      <div className="form-grid">
        <label>
          Task title
          <input
            value={form.title}
            onChange={(e) => update("title", e.target.value)}
            placeholder="e.g. Audit documentation, Submit quarterly review"
            required
          />
        </label>

        <label>
          Assigned coordinator / member
          <CustomSelect
            value={form.employee}
            onChange={(e) => update("employee", e.target.value)}
            options={employees.map((emp) => ({
              value: emp.name,
              label: `${emp.name} (${emp.process})`
            }))}
          />
        </label>

        <label>
          Description
          <textarea
            value={form.description}
            onChange={(e) => update("description", e.target.value)}
            placeholder="Describe the expected outcome and deliverable requirements..."
            rows={3}
          />
        </label>

        <label>
          Process
          <CustomSelect
            value={form.process}
            onChange={(e) => update("process", e.target.value)}
            options={processes.map((proc) => ({
              value: proc.name,
              label: proc.name
            }))}
          />
        </label>

        <label>
          Related document <span className="optional">(optional)</span>
          <CustomSelect
            value={form.document}
            onChange={(e) => update("document", e.target.value)}
            options={[
              { value: "", label: "No related document" },
              ...documents.map((doc) => ({
                value: doc.name,
                label: `${doc.name} (${doc.id})`
              }))
            ]}
          />
        </label>

        <label>
          Due date
          <input
            type="date"
            onChange={(e) => {
              if (e.target.value) {
                const date = new Date(e.target.value);
                const formatted = date.toLocaleDateString("en-GB", {
                  day: "2-digit",
                  month: "short",
                  year: "numeric"
                });
                update("due", formatted);
              }
            }}
          />
        </label>
      </div>

      <div className="modal-actions" style={{ marginTop: "20px" }}>
        <button type="button" className="secondary-button" onClick={onClose} disabled={saving}>
          Cancel
        </button>
        <button
          type="button"
          className="primary-button btn-blue"
          disabled={saving || !form.title.trim()}
          onClick={handleSubmit}
          style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}
        >
          {task ? <Save size={16} /> : <Plus size={17} />}
          <span>{saving ? (task ? "Saving..." : "Assigning...") : (task ? "Save Changes" : "Assign task")}</span>
        </button>
      </div>
    </Modal>
  );
}
