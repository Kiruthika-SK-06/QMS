export const dashboardService = {
  async getStats() {
    try {
      const res = await fetch("/api/dashboard/stats");
      if (!res.ok) throw new Error("Failed to fetch dashboard stats");
      return await res.json();
    } catch (err) {
      console.warn("Failed to load dashboard stats from backend:", err.message);
      return null;
    }
  },

  async getProgress(period = "This Month") {
    try {
      const query = period ? `?period=${encodeURIComponent(period)}` : "";
      const res = await fetch(`/api/dashboard/progress${query}`);
      if (!res.ok) throw new Error("Failed to fetch dynamic progress");
      return await res.json();
    } catch (err) {
      console.warn("Failed to load dynamic progress from backend:", err.message);
      return null;
    }
  }
};

export default dashboardService;
