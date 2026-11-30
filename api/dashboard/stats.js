import { connectDB } from "../../backend/config/db.js";
import { getDashboardStats } from "../../backend/controllers/dashboardController.js";

export default async function handler(req, res) {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");

  if (req.method === "OPTIONS") {
    return res.status(200).end();
  }

  try {
    await connectDB();
  } catch (err) {
    console.warn("DB connect warning in stats handler:", err.message);
  }

  return getDashboardStats(req, res);
}
