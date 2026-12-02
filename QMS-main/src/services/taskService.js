// Task service for QMS Backend API
import { parseErrorResponse } from "../utils/apiError";

const API_BASE = "/api/tasks";

const getAuthHeaders = (token, extra = {}) => {
  const activeToken = token || (typeof localStorage !== "undefined" ? localStorage.getItem("qms_token") : null);
  return {
    ...extra,
    ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {})
  };
};

export const taskService = {
  /**
   * Fetch all tasks
   */
  async fetchTasks(params = {}, token) {
    const query = new URLSearchParams(params).toString();
    const url = query ? `${API_BASE}?${query}` : API_BASE;
    const res = await fetch(url, {
      headers: getAuthHeaders(token)
    });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to load tasks");
    const data = await res.json().catch(() => ({}));
    return data.tasks || [];
  },

  /**
   * Assign a new task
   */
  async createTask(taskData, token) {
    const res = await fetch(API_BASE, {
      method: "POST",
      headers: getAuthHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify(taskData)
    });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to create task");
    const data = await res.json().catch(() => ({}));
    return data.task;
  },

  /**
   * Update task status (Pending, In Progress, Completed)
   */
  async updateTaskStatus(id, status, token) {
    const res = await fetch(`${API_BASE}/${id}/status`, {
      method: "PATCH",
      headers: getAuthHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify({ status })
    });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to update task status");
    const data = await res.json().catch(() => ({}));
    return data.task;
  },

  /**
   * Update / edit task details
   */
  async updateTask(id, taskData, token) {
    const res = await fetch(`${API_BASE}/${id}`, {
      method: "PUT",
      headers: getAuthHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify(taskData)
    });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to update task");
    const data = await res.json().catch(() => ({}));
    return data.task;
  },

  /**
   * Delete task
   */
  async deleteTask(id, token) {
    const res = await fetch(`${API_BASE}/${id}`, {
      method: "DELETE",
      headers: getAuthHeaders(token)
    });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to delete task");
    return true;
  }
};
