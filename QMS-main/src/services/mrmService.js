// Frontend service for Management Review Meeting (MRM) API (MongoDB single source of truth)
import { broadcastSyncInvalidation, parseErrorResponse } from "../utils/apiError";

const API_BASE = "/api/mrm";

const getToken = (token) =>
  token || (typeof localStorage !== "undefined" ? localStorage.getItem("qms_token") : null);

async function apiJson(url, { method = "GET", token = null, body = undefined } = {}, fallbackError = "MRM request failed") {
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

// Deterministic sort: Newly scheduled MRMs ALWAYS placed first, latest scheduled/created at the very top
export function sortMRMs(list) {
  if (!Array.isArray(list)) return [];
  const dummyIds = new Set(["MRM-2026-001", "MRM-2026-002", "MRM-2026-003", "MRM-2026-004"]);

  const getMRMTime = (m) => {
    if (!m) return 0;
    if (typeof m.createdAt === "number" && !isNaN(m.createdAt)) return m.createdAt;
    if (m.createdAt) {
      const t = new Date(m.createdAt).getTime();
      if (!isNaN(t)) return t;
    }
    if (m.scheduledDate) {
      const t = new Date(m.scheduledDate).getTime();
      if (!isNaN(t)) return t;
    }
    return 0;
  };

  return [...list].sort((a, b) => {
    const aIsNew = a.isUserCreated === true || a.isNew === true || (!dummyIds.has(a.id) && !a.id?.endsWith("-001") && !a.id?.endsWith("-002") && !a.id?.endsWith("-003") && !a.id?.endsWith("-004"));
    const bIsNew = b.isUserCreated === true || b.isNew === true || (!dummyIds.has(b.id) && !b.id?.endsWith("-001") && !b.id?.endsWith("-002") && !b.id?.endsWith("-003") && !b.id?.endsWith("-004"));

    if (aIsNew && !bIsNew) return -1;
    if (!aIsNew && bIsNew) return 1;

    const aTime = getMRMTime(a);
    const bTime = getMRMTime(b);
    if (bTime !== aTime) return bTime - aTime;

    return (b.id || "").localeCompare(a.id || "");
  });
}

// Retained for compatibility; localStorage and /sync full-list overwrites are disabled
export function getStoredMRMs() {
  return [];
}

export function saveStoredMRMs() {
  broadcastSyncInvalidation("mrm", "UPDATED");
}

export function mergeMRMs(serverList) {
  return sortMRMs(Array.isArray(serverList) ? serverList : []);
}

export const mrmService = {
  getStoredMRMs,
  saveStoredMRMs,
  mergeMRMs,

  async fetchMRMs(token, role) {
    const activeToken = getToken(token);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const res = await fetch(API_BASE, {
        headers: {
          ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {}),
          ...(role ? { "x-user-role": role } : {})
        },
        signal: controller.signal
      });
      if (!res.ok) throw await parseErrorResponse(res, "Failed to load MRM list");
      const json = await res.json().catch(() => ({}));
      return sortMRMs(Array.isArray(json.data) ? json.data : []);
    } finally {
      clearTimeout(timer);
    }
  },

  async getMRM(id, token) {
    return apiJson(`${API_BASE}/${id}`, { token }, "Failed to load MRM details");
  },

  async createMRM(payload, token) {
    const isReq = payload.requestApprovalImmediately !== false;
    const requestPayload = {
      ...payload,
      ...(payload.id ? { id: payload.id } : {}),
      requestApprovalImmediately: isReq,
      isUserCreated: true
    };
    if (!payload.id) delete requestPayload.id;
    return apiJson(API_BASE, { method: "POST", token, body: requestPayload }, "Failed to schedule MRM meeting");
  },

  async updateMRM(id, data, token) {
    return apiJson(`${API_BASE}/${id}`, { method: "PUT", token, body: data }, "Failed to update MRM");
  },

  async approveMRM(id, { remarks = "" } = {}, token) {
    return apiJson(`${API_BASE}/${id}/approve`, { method: "POST", token, body: { remarks } }, "Failed to approve MRM");
  },

  async shareMeetingEmail(id, token) {
    return apiJson(`${API_BASE}/${id}/share-email`, { method: "POST", token }, "Failed to dispatch MRM email notifications");
  },

  async uploadMoMFile(id, momPayload, token) {
    return apiJson(`${API_BASE}/${id}/upload-mom`, { method: "POST", token, body: momPayload }, "Failed to upload MoM document");
  },

  async requestApproval(id, token) {
    return apiJson(`${API_BASE}/${id}/request-approval`, { method: "POST", token }, "Failed to submit MRM for approval");
  },

  async requestChangesMRM(id, { remarks }, token) {
    return apiJson(`${API_BASE}/${id}/request-changes`, { method: "POST", token, body: { remarks } }, "Failed to request MRM modifications");
  },

  async rejectMRM(id, { reason }, token) {
    return apiJson(`${API_BASE}/${id}/reject`, { method: "POST", token, body: { reason } }, "Failed to reject MRM");
  },

  async resubmitMRM(id, payload, token) {
    return apiJson(`${API_BASE}/${id}/resubmit`, { method: "POST", token, body: payload }, "Failed to resubmit MRM");
  },

  async acknowledgeMRM(id, token) {
    return apiJson(`${API_BASE}/${id}/acknowledge`, { method: "POST", token }, "Failed to acknowledge MRM");
  },

  // Backward-compatibility aliases
  async submitForApproval(id, token) {
    return this.requestApproval(id, token);
  },

  async saveMoM(id, momData, token) {
    return this.uploadMoMFile(id, momData, token);
  },

  async shareMRM(id, token) {
    return this.shareMeetingEmail(id, token);
  },

  downloadMoMUrl(id) {
    return `${API_BASE}/${id}/mom-download`;
  }
};
