/**
 * UI display formatters for QMS records.
 * Note: Strictly formats strings for UI presentation without mutating backend/MongoDB records.
 */

/**
 * Clean task titles for UI display:
 * - Removes automatically generated numeric IDs (e.g., "-1795778231757", "_1795778231757", "#1795778231757")
 * - Removes the word "Checklist" (case-insensitive)
 * - Trims stray separators and collapses extra spaces
 */
export function formatTaskTitle(rawTitle) {
  if (!rawTitle || typeof rawTitle !== "string") return "";

  const cleaned = rawTitle
    // Remove numeric IDs attached via separator (5+ digits, e.g. Checklist-1795778231757)
    .replace(/[\s\-_#]+\d{5,}\b/g, "")
    // Remove standalone long numeric IDs (6+ digits)
    .replace(/\b\d{6,}\b/g, "")
    // Remove the word "Checklist" (whole word, case-insensitive)
    .replace(/\bchecklist\b/gi, "")
    // Remove stray leading/trailing dashes, colons, or whitespace
    .replace(/^[\s\-–—:]+|[\s\-–—:]+$/g, "")
    // Collapse multiple spaces
    .replace(/\s{2,}/g, " ")
    .trim();

  return cleaned || rawTitle.trim();
}

/**
 * Normalize external audit status to a short, clean label for dashboard cards.
 * Removes verbose text such as "Completed & Closed (ISO 9001 Certified)".
 */
export function formatExternalAuditStatus(audit) {
  if (!audit) return "Planned";
  const status = String(audit.status || "").trim();
  const lower = status.toLowerCase();

  if (
    (audit.stage && audit.stage >= 5) ||
    audit.qmsClosure?.closed ||
    lower.includes("completed") ||
    lower.includes("iso 9001 certified")
  ) {
    return "Completed";
  }

  if (audit.stage === 4 || audit.ncClosure?.closed || lower.includes("nc closed")) {
    return "NC Closed";
  }

  if (audit.stage === 3 || lower.includes("nc") || lower.includes("in progress")) {
    return "In Progress";
  }

  if (audit.stage === 2 || audit.shareWithStakeholders?.shared || lower.includes("shared") || lower.includes("scheduled")) {
    return "Scheduled";
  }

  return "Planned";
}
