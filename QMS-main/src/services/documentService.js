// Document service for QMS Backend API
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
    if (!res.ok) throw new Error("Failed to load documents");
    const data = await res.json();
    return data.documents || [];
  },

  /**
   * Fetch single document with version history and related tasks
   */
  async getDocumentById(id, token) {
    const res = await fetch(`${API_BASE}/${id}`, {
      headers: getAuthHeaders(token)
    });
    if (!res.ok) throw new Error("Failed to load document");
    return await res.json();
  },

  /**
   * Create / upload a new controlled document (JSON metadata)
   */
  async createDocument(docData, token) {
    const res = await fetch(API_BASE, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: JSON.stringify(docData)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || "Failed to create document");
    return data.document;
  },

  /**
   * Upload controlled document with actual file attachment via Multer
   */
  async uploadDocumentWithFile(formData, token) {
    const res = await fetch(`${API_BASE}/upload`, {
      method: "POST",
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: formData
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || "Failed to upload document file");
    return data.document;
  },

  /**
   * Upload new document version with file attachment via Multer
   */
  async uploadVersionWithFile(id, formData, token) {
    const res = await fetch(`${API_BASE}/${id}/versions/upload`, {
      method: "POST",
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: formData
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || "Failed to upload new version file");
    return data.document;
  },

  /**
   * Create a new document version
   */
  async createVersion(id, notes = "", token) {
    const res = await fetch(`${API_BASE}/${id}/versions`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: JSON.stringify({ notes })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || "Failed to create new version");
    return data.document;
  },

  /**
   * Update document status (review approval, requested changes, etc.)
   */
  async updateDocumentStatus(id, status, comments = "", token) {
    const res = await fetch(`${API_BASE}/${id}/status`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: JSON.stringify({ status, comments })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || "Failed to update status");
    return data.document;
  },

  /**
   * Delete controlled document
   */
  async deleteDocument(id, token) {
    const res = await fetch(`${API_BASE}/${id}`, {
      method: "DELETE",
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      }
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || "Failed to delete document");
    return data.document;
  },

  /**
   * Update / edit controlled document or template
   */
  async updateDocument(id, docData, token) {
    const res = await fetch(`${API_BASE}/${id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {})
      },
      body: JSON.stringify(docData)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || "Failed to update document");
    return data.document;
  },

  /**
   * Download controlled document securely with JWT authorization
   */
  async downloadDocument(id, token) {
    const res = await fetch(`${API_BASE}/${id}/download`, {
      headers: getAuthHeaders(token)
    });
    if (!res.ok) {
      throw new Error("Unauthorized or failed to download document");
    }
    const blob = await res.blob();
    const disposition = res.headers.get("Content-Disposition") || "";
    const match = disposition.match(/filename="?([^"]+)"?/i);
    const filename = match?.[1] || `${id}_document.txt`;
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
