import React, { useState, useEffect } from "react";
import { useSearchParams } from "react-router-dom";
import { Search, Upload, FileText, AlertCircle } from "lucide-react";
import { useApp } from "../context/AppContext";
import PageIntro from "../components/common/PageIntro";
import DocumentTable from "../components/tables/DocumentTable";
import Modal from "../components/tasks/Modal";
import TemplateEditModal from "../components/common/TemplateEditModal";
import CustomSelect from "../components/common/CustomSelect";

const ALLOWED_FILE_EXTENSIONS = /\.(pdf|doc|docx|xls|xlsx|ppt|pptx|txt|rtf|csv|png|jpe?g)$/i;
const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024;

export default function Documents() {
  const { documents = [], currentUser, uploadDocumentWithFile, processes = [] } = useApp();
  const [searchParams] = useSearchParams();
  const [query, setQuery] = useState(searchParams.get("search") || "");
  const [type, setType] = useState("All");
  const [showUploadModal, setShowUploadModal] = useState(false);
  const [editingDoc, setEditingDoc] = useState(null);
  const [selectedFile, setSelectedFile] = useState(null);
  const [uploadError, setUploadError] = useState("");

  useEffect(() => {
    const urlQuery = searchParams.get("search");
    if (urlQuery !== null) {
      setQuery(urlQuery);
    }
  }, [searchParams]);

  const [uploadForm, setUploadForm] = useState({
    name: "",
    type: "Forms",
    process: "Employee Onboarding",
    description: ""
  });
  const [isSubmitting, setIsSubmitting] = useState(false);

  const isReviewer = currentUser?.role === "qm" || currentUser?.role === "Head";
  const tabs = isReviewer
    ? ["All", "Under Review", "Forms", "Templates", "Procedures"]
    : ["All", "Forms", "Templates", "Procedures"];

  const filtered = (documents || []).filter((document) => {
    const matchesType =
      type === "All" ||
      (type === "Under Review"
        ? document.status === "Under Review" || document.status === "Changes Requested" || document.status === "Draft"
        : document.type === type);

    const matchesQuery =
      document.name.toLowerCase().includes(query.toLowerCase()) ||
      document.id.toLowerCase().includes(query.toLowerCase()) ||
      document.process.toLowerCase().includes(query.toLowerCase());

    return matchesType && matchesQuery;
  });

  const validateSelectedFile = (file) => {
    if (!file) {
      return "Please select a valid document file to upload.";
    }
    if (file.size <= 0) {
      return "The selected file is empty. Please choose a valid non-empty file.";
    }
    if (!ALLOWED_FILE_EXTENSIONS.test(file.name || "")) {
      return "Unsupported file format. Allowed formats: PDF, Word, Excel, PowerPoint, TXT, RTF, CSV, PNG, JPG.";
    }
    if (file.size > MAX_FILE_SIZE_BYTES) {
      return "Selected file exceeds the 25 MB maximum size limit.";
    }
    return "";
  };

  const resetUploadModal = () => {
    setShowUploadModal(false);
    setSelectedFile(null);
    setUploadError("");
    setUploadForm({
      name: "",
      type: "Forms",
      process: processes[0]?.name || "Employee Onboarding",
      description: ""
    });
  };

  const handleUploadSubmit = async (e) => {
    e.preventDefault();
    if (!uploadForm.name.trim()) {
      setUploadError("Please enter a document title.");
      return;
    }

    const fileValidationError = validateSelectedFile(selectedFile);
    if (fileValidationError) {
      setUploadError(fileValidationError);
      return;
    }

    setUploadError("");
    setIsSubmitting(true);
    try {
      const formData = new FormData();
      formData.append("file", selectedFile);
      formData.append("name", uploadForm.name.trim());
      formData.append("type", uploadForm.type);
      formData.append("process", uploadForm.process);
      formData.append("description", uploadForm.description.trim());
      await uploadDocumentWithFile(formData);
      resetUploadModal();
    } catch (err) {
      setUploadError(err.message || "Failed to upload document file.");
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <>
      <PageIntro
        eyebrow="Document control"
        title="Document library"
        description="A single controlled view of Forms, Templates and Procedures. Review and manage lifecycle states directly."
        action={
          currentUser && currentUser.role !== "Head" && currentUser.role !== "auditor" && (
            <button className="primary-button btn-blue" onClick={() => setShowUploadModal(true)}>
              <Upload size={17} />
              <span>Upload document</span>
            </button>
          )
        }
      />

      <div className="filter-bar">
        <label className="search-field">
          <Search size={17} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search documents by title, ID, or process..."
          />
        </label>
        <div className="tabs">
          {tabs.map((item) => (
            <button
              className={type === item ? "tab active" : "tab"}
              onClick={() => setType(item)}
              key={item}
            >
              {item}
            </button>
          ))}
        </div>
      </div>

      <section className="panel">
        {filtered.length > 0 ? (
          <DocumentTable
            items={filtered}
            onEdit={currentUser ? (doc) => setEditingDoc(doc) : undefined}
          />
        ) : (
          <div style={{ padding: "48px 24px", textAlign: "center", color: "#64748b" }}>
            <FileText size={48} style={{ margin: "0 auto 12px", opacity: 0.35, color: "#384FB8" }} />
            <h3 style={{ fontSize: "16px", fontWeight: "600", color: "#1e293b", marginBottom: "6px" }}>
              No Controlled Documents Found
            </h3>
            <p style={{ fontSize: "13px", maxWidth: "440px", margin: "0 auto" }}>
              No documents match your filter criteria. Authorized coordinators can upload and register new controlled documents using the button above.
            </p>
          </div>
        )}
      </section>

      {editingDoc && (
        <TemplateEditModal
          template={editingDoc}
          onClose={() => setEditingDoc(null)}
          onSave={() => setEditingDoc(null)}
        />
      )}

      {showUploadModal && (
        <Modal title="Upload Controlled Document" onClose={resetUploadModal}>
          <form onSubmit={handleUploadSubmit} noValidate>
            {uploadError && (
              <div
                role="alert"
                style={{
                  display: "flex",
                  alignItems: "flex-start",
                  gap: "8px",
                  padding: "10px 12px",
                  background: "#fef2f2",
                  border: "1px solid #fecaca",
                  borderRadius: "8px",
                  color: "#991b1b",
                  fontSize: "13px",
                  marginBottom: "14px"
                }}
              >
                <AlertCircle size={16} style={{ flexShrink: 0, marginTop: "2px" }} />
                <span>{uploadError}</span>
              </div>
            )}

            <div className="form-grid">
              <label>
                Document Title
                <input
                  type="text"
                  required
                  placeholder="Enter document title"
                  value={uploadForm.name}
                  onChange={(e) => {
                    setUploadForm({ ...uploadForm, name: e.target.value });
                    if (uploadError) setUploadError("");
                  }}
                />
              </label>

              <label>
                Document Type
                <CustomSelect
                  value={uploadForm.type}
                  onChange={(e) => setUploadForm({ ...uploadForm, type: e.target.value })}
                  options={["Forms", "Templates", "Procedures"]}
                />
              </label>

              <label>
                Associated Process
                <CustomSelect
                  value={uploadForm.process}
                  onChange={(e) => setUploadForm({ ...uploadForm, process: e.target.value })}
                  options={processes.map((proc) => ({ value: proc.name, label: proc.name }))}
                />
              </label>

              <label>
                Attach Document File <span style={{ color: "#ef4444" }}>*</span>
                <div
                  style={{
                    position: "relative",
                    width: "100%",
                    minHeight: "42px",
                    height: "42px",
                    border: uploadError && !selectedFile ? "1.5px solid #ef4444" : "1.5px solid #7B91E3",
                    borderRadius: "8px",
                    background: "#ffffff",
                    padding: "0 10px",
                    display: "flex",
                    alignItems: "center",
                    gap: "10px",
                    cursor: "pointer",
                    boxSizing: "border-box"
                  }}
                  onClick={() => document.getElementById("document-file-input")?.click()}
                >
                  <input
                    id="document-file-input"
                    type="file"
                    style={{ position: "absolute", opacity: 0, width: 0, height: 0, pointerEvents: "none" }}
                    onChange={(e) => {
                      const file = e.target.files[0] || null;
                      setSelectedFile(file);
                      const fileErr = file ? validateSelectedFile(file) : "";
                      setUploadError(fileErr);
                      if (file && !fileErr && !uploadForm.name) {
                        setUploadForm({ ...uploadForm, name: file.name.replace(/\.[^/.]+$/, "") });
                      }
                    }}
                    accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.rtf,.csv,.png,.jpg,.jpeg"
                  />
                  <button
                    type="button"
                    style={{
                      background: "#0C1979",
                      color: "#ffffff",
                      border: "none",
                      borderRadius: "6px",
                      padding: "6px 14px",
                      fontSize: "12.5px",
                      fontWeight: "600",
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px",
                      cursor: "pointer",
                      flexShrink: 0,
                      transition: "background 0.18s ease"
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.background = "#384FB8")}
                    onMouseLeave={(e) => (e.currentTarget.style.background = "#0C1979")}
                    onClick={(e) => {
                      e.stopPropagation();
                      document.getElementById("document-file-input")?.click();
                    }}
                  >
                    <Upload size={14} />
                    <span>Choose File</span>
                  </button>
                  <span
                    style={{
                      fontSize: "13px",
                      color: selectedFile ? "#050B3B" : "#64748b",
                      fontWeight: selectedFile ? "600" : "400",
                      overflow: "hidden",
                      textOverflow: "ellipsis",
                      whiteSpace: "nowrap"
                    }}
                  >
                    {selectedFile ? `${selectedFile.name} (${(selectedFile.size / 1024).toFixed(1)} KB)` : "No file chosen"}
                  </span>
                </div>
              </label>

              <label>
                Description
                <textarea
                  placeholder="Enter a brief document description"
                  value={uploadForm.description}
                  onChange={(e) => setUploadForm({ ...uploadForm, description: e.target.value })}
                  rows={3}
                />
              </label>
            </div>

            <div className="modal-actions" style={{ marginTop: "20px" }}>
              <button
                type="button"
                className="secondary-button"
                onClick={resetUploadModal}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="primary-button btn-blue"
                disabled={isSubmitting}
              >
                <Upload size={16} />
                <span>{isSubmitting ? "Uploading..." : "Register Document"}</span>
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  );
}
