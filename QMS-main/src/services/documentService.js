// Document service for QMS Backend API
import { parseErrorResponse } from "../utils/apiError";

const API_BASE = "/api/documents";

const getAuthHeaders = (token, extra = {}) => {
  const activeToken = token || (typeof localStorage !== "undefined" ? localStorage.getItem("qms_token") : null);
  return {
    ...extra,
    ...(activeToken ? { Authorization: `Bearer ${activeToken}` } : {})
  };
};

export const documentService = {
  /**
   * Fetch all documents with optional filters
   */
  async fetchDocuments(params = {}, token) {
    const query = new URLSearchParams(params).toString();
    const url = query ? `${API_BASE}?${query}` : API_BASE;
    const res = await fetch(url, {
      headers: getAuthHeaders(token)
    });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to load documents");
    const data = await res.json().catch(() => ({}));
    return data.documents || [];
  },

  /**
   * Fetch single document with version history and related tasks
   */
  async getDocumentById(id, token) {
    const res = await fetch(`${API_BASE}/${id}`, {
      headers: getAuthHeaders(token)
    });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to load document");
    return await res.json();
  },

  /**
   * Create / upload a new controlled document (JSON metadata)
   */
  async createDocument(docData, token) {
    const res = await fetch(API_BASE, {
      method: "POST",
      headers: getAuthHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify(docData)
    });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to create document");
    const data = await res.json().catch(() => ({}));
    return data.document;
  },

  /**
   * Upload controlled document with actual file attachment via Multer
   */
  async uploadDocumentWithFile(formData, token) {
    const res = await fetch(`${API_BASE}/upload`, {
      method: "POST",
      headers: getAuthHeaders(token),
      body: formData
    });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to upload document file");
    const data = await res.json().catch(() => ({}));
    return data.document;
  },

  /**
   * Upload new document version with file attachment via Multer
   */
  async uploadVersionWithFile(id, formData, token) {
    const res = await fetch(`${API_BASE}/${id}/versions/upload`, {
      method: "POST",
      headers: getAuthHeaders(token),
      body: formData
    });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to upload new version file");
    const data = await res.json().catch(() => ({}));
    return data.document;
  },

  /**
   * Create a new document version
   */
  async createVersion(id, notes = "", token) {
    const res = await fetch(`${API_BASE}/${id}/versions`, {
      method: "POST",
      headers: getAuthHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify({ notes })
    });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to create new version");
    const data = await res.json().catch(() => ({}));
    return data.document;
  },

  /**
   * Update document status (review approval, requested changes, etc.)
   */
  async updateDocumentStatus(id, status, comments = "", token) {
    const res = await fetch(`${API_BASE}/${id}/status`, {
      method: "PATCH",
      headers: getAuthHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify({ status, comments })
    });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to update status");
    const data = await res.json().catch(() => ({}));
    return data.document;
  },

  /**
   * Delete controlled document
   */
  async deleteDocument(id, token) {
    const res = await fetch(`${API_BASE}/${id}`, {
      method: "DELETE",
      headers: getAuthHeaders(token)
    });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to delete document");
    const data = await res.json().catch(() => ({}));
    return data.document;
  },

  /**
   * Update / edit controlled document or template
   */
  async updateDocument(id, docData, token) {
    const res = await fetch(`${API_BASE}/${id}`, {
      method: "PUT",
      headers: getAuthHeaders(token, { "Content-Type": "application/json" }),
      body: JSON.stringify(docData)
    });
    if (!res.ok) throw await parseErrorResponse(res, "Failed to update document");
    const data = await res.json().catch(() => ({}));
    return data.document;
  },

  /**
   * Fetch actual stored document file as a Blob for inline viewing
   */
  async fetchDocumentFile(id, { inline = true } = {}, token) {
    const query = inline ? "?inline=true" : "";
    const res = await fetch(`${API_BASE}/${id}/download${query}`, {
      headers: getAuthHeaders(token)
    });
    if (!res.ok) {
      throw await parseErrorResponse(res, "Uploaded document file is missing or unavailable.");
    }
    const blob = await res.blob();
    const disposition = res.headers.get("Content-Disposition") || "";
    const match = disposition.match(/filename="?([^"]+)"?/i);
    const filename = match?.[1] || `${id}_document`;
    const mimeType = blob.type || res.headers.get("Content-Type") || "";
    const url = URL.createObjectURL(blob);
    return { blob, url, filename, mimeType };
  },

  /**
   * Download controlled document securely with JWT authorization
   */
  async downloadDocument(id, token) {
    const res = await fetch(`${API_BASE}/${id}/download`, {
      headers: getAuthHeaders(token)
    });
    if (!res.ok) {
      throw await parseErrorResponse(res, "Uploaded document file is missing or unavailable.");
    }
    const blob = await res.blob();
    const disposition = res.headers.get("Content-Disposition") || "";
    const match = disposition.match(/filename="?([^"]+)"?/i);
    const filename = match?.[1] || `${id}_document`;
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }
};
