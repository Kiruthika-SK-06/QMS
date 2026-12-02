// Frontend service for Internal Quality Audit (IQA) API (MongoDB single source of truth)
import { broadcastSyncInvalidation, parseErrorResponse } from "../utils/apiError";

const API_BASE = "/api/audit";

const getToken = (token) =>
  token || (typeof localStorage !== "undefined" ? localStorage.getItem("qms_token") : null);

async function apiJson(url, { method = "GET", token = null, body = undefined } = {}, fallbackError = "Request failed") {
  const activeToken = getToken(token);
  const headers = {
    ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {})
  };
  let reqBody = body;
  if (body !== undefined && !(body instanceof FormData)) {
    headers["Content-Type"] = "application/json";
    reqBody = JSON.stringify(body);
  }

  const res = await fetch(url, { method, headers, body: reqBody });
  if (!res.ok) {
    throw await parseErrorResponse(res, fallbackError);
  }
  const json = await res.json().catch(() => ({}));
  return json.data ?? json;
}

// Deterministic sort: Newly scheduled audits ALWAYS placed first, prebuilt dummy data below
export function sortAudits(list) {
  if (!Array.isArray(list)) return [];
  const dummyIds = new Set(["IA-2026-001", "IA-2026-002", "IA-2026-003"]);

  return [...list].sort((a, b) => {
    const aIsNew = a.isUserCreated === true || a.isNew === true || (!dummyIds.has(a.id) && !a.id?.endsWith("-001") && !a.id?.endsWith("-002") && !a.id?.endsWith("-003"));
    const bIsNew = b.isUserCreated === true || b.isNew === true || (!dummyIds.has(b.id) && !b.id?.endsWith("-001") && !b.id?.endsWith("-002") && !b.id?.endsWith("-003"));

    if (aIsNew && !bIsNew) return -1;
    if (!aIsNew && bIsNew) return 1;

    if (aIsNew && bIsNew) {
      const aTime = a.createdAt || 0;
      const bTime = b.createdAt || 0;
      if (bTime !== aTime) return bTime - aTime;
      return (b.id || "").localeCompare(a.id || "");
    }

    return (a.id || "").localeCompare(b.id || "");
  });
}

// Retained for compatibility; localStorage is never authoritative over MongoDB
export function getStoredAudits() {
  return [];
}

export function saveStoredAudits() {
  broadcastSyncInvalidation("audit", "UPDATED");
}

export function mergeAudits(serverList) {
  return sortAudits(Array.isArray(serverList) ? serverList : []);
}

export const auditService = {
  // No-op compatibility method; never pushes stale snapshots to overwrite MongoDB
  async syncAuditsToServer() {
    return null;
  },

  async fetchAudits(token) {
    const activeToken = getToken(token);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(API_BASE, {
        headers: activeToken ? { Authorization: `Bearer ${activeToken}` } : {},
        signal: controller.signal
      });
      if (!res.ok) throw await parseErrorResponse(res, "Failed to load audit list");
      const json = await res.json().catch(() => ({}));
      return sortAudits(Array.isArray(json.data) ? json.data : []);
    } finally {
      clearTimeout(timer);
    }
  },

  async getAudit(id, token) {
    return apiJson(`${API_BASE}/${id}`, { token }, "Failed to load audit details");
  },

  async createAudit(payload, token) {
    const requestPayload = { ...payload, isUserCreated: true };
    if (!payload.id) delete requestPayload.id;
    return apiJson(API_BASE, { method: "POST", token, body: requestPayload }, "Failed to schedule internal audit");
  },

  async confirmSchedule(id, remarks, token) {
    return apiJson(`${API_BASE}/${id}/confirm-schedule`, { method: "POST", token, body: { remarks } }, "Failed to confirm audit schedule");
  },

  async shareSchedule(id, token) {
    return apiJson(`${API_BASE}/${id}/share-schedule`, { method: "POST", token }, "Failed to share audit schedule");
  },

  async submitNoticingSheet(id, payload, token) {
    return apiJson(`${API_BASE}/${id}/noticing-sheet`, { method: "POST", token, body: payload }, "Failed to submit noticing sheet");
  },

  async shareNCDocs(id, payload, token) {
    return apiJson(`${API_BASE}/${id}/share-nc-docs`, { method: "POST", token, body: payload }, "Failed to share NC documents");
  },

  async auditeeClose(id, payload, token) {
    return apiJson(`${API_BASE}/${id}/auditee-close`, { method: "POST", token, body: payload }, "Failed to submit auditee closure");
  },

  async finalCloseAudit(id, remarks, token) {
    return apiJson(`${API_BASE}/${id}/final-close`, { method: "POST", token, body: { remarks } }, "Failed to complete final audit close");
  }
};
