const getAuthHeaders = (token) => {
  const activeToken = token || (typeof localStorage !== "undefined" ? localStorage.getItem("qms_token") : null);
  return activeToken ? { Authorization: `Bearer ${activeToken}` } : {};
};

export const dashboardService = {
  async getStats(token) {
    try {
      const res = await fetch("/api/dashboard/stats", {
        headers: getAuthHeaders(token)
      });
      if (!res.ok) throw new Error("Failed to fetch dashboard stats");
      return await res.json();
    } catch (err) {
      console.warn("Failed to load dashboard stats from backend:", err.message);
      return null;
    }
  },

  async getProgress(period = "This Month", token) {
    try {
      const query = period ? `?period=${encodeURIComponent(period)}` : "";
      const res = await fetch(`/api/dashboard/progress${query}`, {
        headers: getAuthHeaders(token)
      });
      if (!res.ok) throw new Error("Failed to fetch dynamic progress");
      return await res.json();
    } catch (err) {
      console.warn("Failed to load dynamic progress from backend:", err.message);
      return null;
    }
  }
};

export default dashboardService;
