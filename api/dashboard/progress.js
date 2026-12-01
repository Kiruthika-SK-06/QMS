import { connectDB } from "../../backend/config/db.js";
import { getDynamicProgress } from "../../backend/controllers/dashboardController.js";
import { authenticateToken } from "../../backend/middleware/authMiddleware.js";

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
    console.warn("DB connect warning in progress handler:", err.message);
  }

  return authenticateToken(req, res, () => getDynamicProgress(req, res));
}
