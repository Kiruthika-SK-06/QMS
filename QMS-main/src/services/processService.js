// Process and organizational services for QMS Backend API
import { parseErrorResponse } from "../utils/apiError";

const getAuthHeaders = (token) => {
  const activeToken = token || (typeof localStorage !== "undefined" ? localStorage.getItem("qms_token") : null);
  return activeToken ? { Authorization: `Bearer ${activeToken}` } : {};
};

export const processService = {
  /**
   * Fetch all processes
   */
  async fetchProcesses(token) {
    const res = await fetch("/api/processes", { headers: getAuthHeaders(token) });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to load processes");
    const data = await res.json();
    return data.processes || [];
  },

  /**
   * Fetch management overview, stats, and timeline for QM Head
   */
  async fetchHeadOverview(token) {
    const res = await fetch("/api/processes/head-overview", { headers: getAuthHeaders(token) });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to load management overview");
    return await res.json();
  },

  /**
   * Fetch employees directory
   */
  async fetchEmployees(token) {
    const res = await fetch("/api/employees", { headers: getAuthHeaders(token) });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to load employees");
    const data = await res.json();
    return data.employees || [];
  },

  /**
   * Fetch audit trail activity log
   */
  async fetchActivities(limit = 20, token) {
    const res = await fetch(`/api/activities?limit=${limit}`, { headers: getAuthHeaders(token) });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to load activity log");
    const data = await res.json();
    return data.activities || [];
  }
};
