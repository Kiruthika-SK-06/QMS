// Frontend service for External Quality Audit (ISO 9001:2015) API (MongoDB single source of truth)
import { broadcastSyncInvalidation, parseErrorResponse } from "../utils/apiError";

const API_BASE = "/api/external-audit";

const getToken = (token) =>
  token || (typeof localStorage !== "undefined" ? localStorage.getItem("qms_token") : null);

async function apiJson(url, { method = "GET", token = null, body = undefined } = {}, fallbackError = "External audit request failed") {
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

// Deterministic sort: Newly logged/scheduled External Audits ALWAYS placed first, prebuilt dummy data below
export function sortExternalAudits(list) {
  if (!Array.isArray(list)) return [];
  const dummyIds = new Set(["EA-2026-001", "EA-2026-002", "EA-2026-003", "EA-2026-004", "EA-2026-005"]);

  return [...list].sort((a, b) => {
    const aIsNew = a.isUserCreated === true || a.isNew === true || (!dummyIds.has(a.id) && !a.id?.endsWith("-001") && !a.id?.endsWith("-002") && !a.id?.endsWith("-003") && !a.id?.endsWith("-004") && !a.id?.endsWith("-005"));
    const bIsNew = b.isUserCreated === true || b.isNew === true || (!dummyIds.has(b.id) && !b.id?.endsWith("-001") && !b.id?.endsWith("-002") && !b.id?.endsWith("-003") && !b.id?.endsWith("-004") && !b.id?.endsWith("-005"));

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

// Retained for compatibility; localStorage and /sync full-list overwrites are disabled
export function getStoredExternalAudits() {
  return [];
}

export function saveStoredExternalAudits() {
  broadcastSyncInvalidation("externalAudit", "UPDATED");
}

export function mergeExternalAudits(serverList) {
  return sortExternalAudits(Array.isArray(serverList) ? serverList : []);
}

export const externalAuditService = {
  async fetchExternalAudits(arg1, arg2) {
    let token = null;
    let role = null;
    if (typeof arg1 === "string" && (arg1.startsWith("session-token-") || arg1.startsWith("eyJ") || arg1.includes("."))) {
      token = arg1;
      role = arg2;
    } else if (typeof arg2 === "string" && (arg2.startsWith("session-token-") || arg2.startsWith("eyJ") || arg2.includes("."))) {
      role = arg1;
      token = arg2;
    } else {
      role = arg1;
      token = arg2;
    }

    const activeToken = getToken(token);
    const res = await fetch(`${API_BASE}?role=${encodeURIComponent(role || "")}`, {
      headers: {
        ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {}),
        ...(role ? { "x-user-role": role } : {})
      }
    });
    if (!res.ok) {
      throw await parseErrorResponse(res, "Failed to load external audits");
    }
    const json = await res.json().catch(() => ({}));
    const serverData = json.data || json;
    return sortExternalAudits(Array.isArray(serverData) ? serverData : []);
  },

  async logReceivedSchedule(auditData, token) {
    return this.logSchedule(auditData, token);
  },

  async logSchedule(auditData, token) {
    const requestPayload = {
      ...auditData,
      leadAuditor: auditData.leadAuditor || {
        name: auditData.auditorName || "Lead External Auditor",
        title: auditData.auditorTitle || "Lead External Auditor (ISO 9001:2015)",
        agency: auditData.externalAgency || "TÜV SÜD South Asia Certification Body",
        email: auditData.auditorEmail || "lead.auditor@tuvsud.com",
        phone: auditData.auditorPhone || "+91 98230 45678"
      },
      incomingScheduleEmail: auditData.incomingScheduleEmail || {
        subject: auditData.emailSubject,
        bodyHtml: auditData.emailBody ? `<p>${auditData.emailBody.replace(/\n/g, "<br/>")}</p>` : undefined,
        fileName: auditData.planFileName
      },
      isUserCreated: true
    };
    if (!auditData.id) delete requestPayload.id;

    return apiJson(API_BASE, { method: "POST", token, body: requestPayload }, "Failed to log external audit schedule");
  },

  async shareScheduleToAll(id, shareNotice = {}, token) {
    return this.shareSchedule(id, shareNotice, token);
  },

  async shareSchedule(id, shareNotice = {}, token) {
    return apiJson(`${API_BASE}/${id}/share-schedule`, { method: "POST", token, body: shareNotice }, "Failed to share external audit schedule");
  },

  async uploadNCDocs(id, ncData, token) {
    return apiJson(`${API_BASE}/${id}/upload-nc`, { method: "POST", token, body: ncData }, "Failed to upload external audit NC documents");
  },

  async downloadNCDocument(id, token) {
    const activeToken = getToken(token);
    const res = await fetch(`${API_BASE}/${id}/download-nc`, {
      headers: {
        ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {})
      }
    });
    if (!res.ok) {
      throw await parseErrorResponse(res, "Uploaded NC document file is missing or unavailable.");
    }
    const blob = await res.blob();
    const disposition = res.headers.get("Content-Disposition") || "";
    const match = disposition.match(/filename="?([^"]+)"?/i);
    const filename = match?.[1] || `${id}_NC_Document`;
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  },

  async closeCourseCoordinatorNC(id, resolutionData = {}, token) {
    return apiJson(`${API_BASE}/${id}/close-nc`, { method: "POST", token, body: resolutionData }, "Failed to close NC resolution");
  },

  async closeExternalAudit(id, closureData = {}, token) {
    return apiJson(`${API_BASE}/${id}/close`, { method: "POST", token, body: closureData }, "Failed to close external audit process");
  }
};
