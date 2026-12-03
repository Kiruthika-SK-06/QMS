import React, { useState } from "react";
import { Check, Clock, PlayCircle, FileText, Trash2, Edit } from "lucide-react";
import StatusBadge from "../common/StatusBadge";
import Modal from "../tasks/Modal";
import TaskModal from "../tasks/TaskModal";
import { useApp } from "../../context/AppContext";
import { formatTaskTitle } from "../../utils/formatters";

export default function TaskTable({ items = [] }) {
  const { updateTaskStatus, updateTask, deleteTask, currentUser } = useApp();
  const [selectedTask, setSelectedTask] = useState(null);
  const [editingTask, setEditingTask] = useState(null);
  const [updating, setUpdating] = useState(false);

  const handleStatusChange = async (newStatus) => {
    if (!selectedTask) return;
    setUpdating(true);
    try {
      await updateTaskStatus(selectedTask.id, newStatus);
      setSelectedTask((prev) => (prev ? { ...prev, status: newStatus } : null));
    } catch (err) {
      console.error("Error updating task status:", err);
      alert(err.message || "Failed to update task status");
    } finally {
      setUpdating(false);
    }
  };

  const handleDeleteTask = async () => {
    if (!selectedTask) return;
    if (window.confirm(`Are you sure you want to delete task "${formatTaskTitle(selectedTask.title || selectedTask.name)}"?`)) {
      setUpdating(true);
      try {
        await deleteTask(selectedTask.id);
        setSelectedTask(null);
      } catch (err) {
        console.error("Error deleting task:", err);
      } finally {
        setUpdating(false);
      }
    }
  };

  if (!items || items.length === 0) {
    return (
      <div style={{ padding: "30px", textAlign: "center", color: "#64748b" }}>
        <p>No tasks found matching your criteria.</p>
      </div>
    );
  }

  return (
    <>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Task</th>
              <th>Process</th>
              <th>Assigned date</th>
              <th>Due date</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {items.map((task) => {
              const displayTitle = formatTaskTitle(task.title || task.name);
              return (
              <tr key={task.id}>
                <td>
                  <strong>{displayTitle}</strong>
                </td>
                <td>{task.process}</td>
                <td>{task.assigned}</td>
                <td>{task.due}</td>
                <td>
                  <StatusBadge status={task.status} />
                </td>
                <td>
                  <div style={{ display: "inline-flex", gap: "6px", alignItems: "center" }}>
                    <button
                      className="row-action"
                      onClick={() => setSelectedTask(task)}
                      style={{ cursor: "pointer" }}
                    >
                      Open
                    </button>
                    {currentUser && (
                      <>
                        <button
                          className="row-action"
                          onClick={() => setEditingTask(task)}
                          style={{ cursor: "pointer", color: "var(--navy)", fontWeight: "600" }}
                          title="Edit task"
                        >
                          Edit
                        </button>
                        <button
                          className="row-action"
                          onClick={async () => {
                            if (window.confirm(`Are you sure you want to delete task "${displayTitle}"?`)) {
                              await deleteTask(task.id);
                            }
                          }}
                          style={{ cursor: "pointer", color: "var(--status-red)", fontWeight: "600" }}
                          title="Delete task"
                        >
                          Delete
                        </button>
                      </>
                    )}
                  </div>
                </td>
              </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {selectedTask && (
        <Modal title={`Task: ${selectedTask.id}`} onClose={() => setSelectedTask(null)}>
          <div
            className="review-summary"
            style={{
              fontFamily: "inherit",
              fontSize: "13.5px",
              lineHeight: "1.5"
            }}
          >
            {[
              { label: "Title", value: formatTaskTitle(selectedTask.title || selectedTask.name) },
              { label: "Process", value: selectedTask.process },
              { label: "Assigned to", value: selectedTask.employee || selectedTask.assignedTo },
              { label: "Assigned date", value: selectedTask.assigned },
              { label: "Due date", value: selectedTask.due },
              { label: "Status", value: <StatusBadge status={selectedTask.status} /> },
              ...(selectedTask.document
                ? [{ label: "Related document", value: selectedTask.document }]
                : [])
            ].map((item) => (
              <div
                key={item.label}
                style={{
                  display: "flex",
                  alignItems: "baseline",
                  flexWrap: "wrap",
                  gap: "6px",
                  fontFamily: "inherit",
                  fontSize: "13.5px",
                  color: "var(--ink)"
                }}
              >
                <span style={{ fontWeight: "600", color: "var(--muted)" }}>
                  {item.label}:
                </span>
                <span style={{ fontWeight: "500", color: "var(--ink)" }}>
                  {item.value || "—"}
                </span>
              </div>
            ))}
          </div>

          <div className="modal-actions" style={{ marginTop: "20px", display: "flex", gap: "10px", justifyContent: "flex-end" }}>
            {selectedTask.status === "Pending" && (
              <button
                type="button"
                className="secondary-button"
                disabled={updating}
                onClick={() => handleStatusChange("In Progress")}
                style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}
              >
                <PlayCircle size={16} /> Start Task
              </button>
            )}

            {selectedTask.status !== "Completed" ? (
              <button
                type="button"
                className="primary-button"
                disabled={updating}
                onClick={() => handleStatusChange("Completed")}
                style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}
              >
                <Check size={16} /> Mark as Completed
              </button>
            ) : (
              <button
                type="button"
                className="secondary-button"
                disabled={updating}
                onClick={() => handleStatusChange("In Progress")}
                style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}
              >
                <Clock size={16} /> Reopen Task
              </button>
            )}

            {currentUser && (
              <>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={updating}
                  onClick={() => {
                    const toEdit = selectedTask;
                    setSelectedTask(null);
                    setEditingTask(toEdit);
                  }}
                  style={{ display: "inline-flex", alignItems: "center", gap: "6px", color: "var(--navy)" }}
                >
                  <Edit size={16} /> Edit Task
                </button>
                <button
                  type="button"
                  className="secondary-button"
                  disabled={updating}
                  onClick={handleDeleteTask}
                  style={{ color: "var(--status-red)", borderColor: "var(--status-red-border)", display: "inline-flex", alignItems: "center", gap: "6px" }}
                >
                  <Trash2 size={16} /> Delete
                </button>
              </>
            )}

            <button
              type="button"
              className="plain-button"
              onClick={() => setSelectedTask(null)}
            >
              Close
            </button>
          </div>
        </Modal>
      )}

      {/* Edit Task Modal */}
      {editingTask && (
        <TaskModal
          task={editingTask}
          onClose={() => setEditingTask(null)}
          onSave={async (formData) => {
            await updateTask(editingTask.id, formData);
            setEditingTask(null);
          }}
        />
      )}
    </>
  );
}
