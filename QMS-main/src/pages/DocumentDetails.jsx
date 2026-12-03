import React, { useState, useEffect } from "react";
import { NavLink, useNavigate, useParams } from "react-router-dom";
import { Download, Eye, Plus, Edit, Trash2, AlertTriangle, FileText, Loader2, ExternalLink } from "lucide-react";
import { useApp } from "../context/AppContext";
import PageIntro from "../components/common/PageIntro";
import SectionHeader from "../components/common/SectionHeader";
import Detail from "../components/common/Detail";
import EmptyState from "../components/common/EmptyState";
import StatusBadge from "../components/common/StatusBadge";
import VersionHistory from "../components/tables/VersionHistory";
import TaskTable from "../components/tables/TaskTable";
import TemplateEditModal from "../components/common/TemplateEditModal";
import Modal from "../components/tasks/Modal";

export default function DocumentDetails() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { documents, tasks, currentUser, addVersion, downloadDocument, fetchDocumentFile, deleteDocument } = useApp();
  const [showEditModal, setShowEditModal] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [creatingVersion, setCreatingVersion] = useState(false);

  const [fileLoading, setFileLoading] = useState(true);
  const [fileError, setFileError] = useState("");
  const [filePreview, setFilePreview] = useState(null);
  const [textContent, setTextContent] = useState("");

  const document = documents.find((item) => item.id === id);

  useEffect(() => {
    if (!document?.id) {
      setFileLoading(false);
      return undefined;
    }

    let cancelled = false;
    let activeObjectUrl = null;

    const loadActualFile = async () => {
      setFileLoading(true);
      setFileError("");
      setTextContent("");
      setFilePreview(null);

      try {
        const result = await fetchDocumentFile(document.id, { inline: true });
        if (cancelled) {
          if (result?.url) URL.revokeObjectURL(result.url);
          return;
        }
        activeObjectUrl = result.url;
        setFilePreview(result);

        const lowerName = (result.filename || "").toLowerCase();
        const isTextLike =
          (result.mimeType || "").startsWith("text/") ||
          /\.(txt|csv|rtf)$/i.test(lowerName);
        if (isTextLike && result.blob) {
          const text = await result.blob.text();
          if (!cancelled) setTextContent(text);
        }
      } catch (err) {
        if (!cancelled) {
          setFileError(err.message || "The uploaded document file is missing or inaccessible.");
        }
      } finally {
        if (!cancelled) {
          setFileLoading(false);
        }
      }
    };

    loadActualFile();

    return () => {
      cancelled = true;
      if (activeObjectUrl) {
        URL.revokeObjectURL(activeObjectUrl);
      }
    };
  }, [document?.id, document?.version, document?.fileUrl]);

  if (!document) return <EmptyState title="Document not found" />;

  const relatedTasks = tasks.filter((task) => task.document === document.name);

  const handleOpenActualFile = () => {
    if (filePreview?.url) {
      window.open(filePreview.url, "_blank", "noopener,noreferrer");
    } else if (!fileLoading) {
      setFileError(
        fileError || "The uploaded document file is missing or inaccessible on the server."
      );
    }
  };

  const handleDownloadActualFile = async () => {
    try {
      await downloadDocument(document.id);
    } catch (err) {
      setFileError(err.message || "Unable to download the uploaded document file.");
    }
  };

  const handleCreateVersion = async () => {
    if (creatingVersion) return;
    setCreatingVersion(true);
    try {
      await addVersion(document.id);
    } catch (err) {
      alert(err.message || "Failed to create new document version");
    } finally {
      setCreatingVersion(false);
    }
  };

  const handleDelete = async () => {
    setDeleting(true);
    try {
      await deleteDocument(document.id);
      navigate("/documents");
    } catch (err) {
      alert(err.message || "Failed to delete document");
      setDeleting(false);
    }
  };

  const lowerFileName = (filePreview?.filename || document.originalName || document.fileName || "").toLowerCase();
  const mime = (filePreview?.mimeType || document.mimeType || "").toLowerCase();
  const isPdf = mime.includes("pdf") || lowerFileName.endsWith(".pdf");
  const isImage = mime.startsWith("image/") || /\.(png|jpe?g|gif|webp)$/i.test(lowerFileName);
  const isText = mime.startsWith("text/") || /\.(txt|csv|rtf)$/i.test(lowerFileName);

  return (
    <>
      <PageIntro
        eyebrow="Document details"
        title={document.name}
        description={`${document.type} · ${document.process} · Owned by ${document.owner}`}
        action={
          <div className="button-group">
            <button
              className="secondary-button"
              type="button"
              onClick={handleOpenActualFile}
              disabled={fileLoading}
            >
              <Eye size={16} /> View file
            </button>
            <button
              className="secondary-button"
              type="button"
              onClick={handleDownloadActualFile}
              disabled={fileLoading || Boolean(fileError)}
            >
              <Download size={16} /> Download
            </button>
            {currentUser && currentUser.role !== "Head" && currentUser.role !== "auditor" && (
              <>
                <button
                  className="secondary-button"
                  onClick={() => setShowEditModal(true)}
                  style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}
                >
                  <Edit size={16} /> Edit {document.type === "Templates" ? "template" : "document"}
                </button>
                <button
                  className="primary-button btn-blue"
                  disabled={creatingVersion}
                  onClick={handleCreateVersion}
                >
                  <Plus size={16} />
                  <span>{creatingVersion ? "Creating version..." : "Create new version"}</span>
                </button>
                {currentUser?.role === "qm" && (
                  <button
                    className="primary-button btn-red"
                    onClick={() => setShowDeleteModal(true)}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "6px"
                    }}
                  >
                    <Trash2 size={16} />
                    <span>Delete</span>
                  </button>
                )}
              </>
            )}
          </div>
        }
      />

      <div className="detail-grid">
        <section className="panel">
          <SectionHeader title="Document information" />
          <div className="detail-list">
            <Detail label="Document name" value={document.name} />
            <Detail label="Document type" value={document.type} />
            <Detail label="Process" value={document.process} />
            <Detail label="Course coordinator" value={document.owner} />
            <Detail label="Current version" value={`Version ${document.version}`} />
            <Detail label="Last updated" value={document.updated} />
            <Detail label="Updated by" value={document.updatedBy} />
            <Detail label="Status" value={<StatusBadge status={document.status} />} />
          </div>
        </section>
        <section className="panel">
          <SectionHeader title="Lifecycle" />
          <div className="workflow">
            {["Draft", "Submitted", "Under Review", "Approved"].map((step, index) => (
              <div
                className={`workflow-step ${document.status === step || (index === 0 && document.status === "Changes Requested") ? "current" : ""}`}
                key={step}
              >
                <span>{index + 1}</span>
                <strong>{step}</strong>
                {index < 3 && <i />}
              </div>
            ))}
          </div>
        </section>
      </div>

      <section className="panel">
        <SectionHeader
          title="Uploaded Document"
          action={
            filePreview?.url && (
              <button
                type="button"
                className="text-link"
                onClick={handleOpenActualFile}
                style={{ cursor: "pointer", background: "none", border: "none", font: "inherit", display: "inline-flex", alignItems: "center", gap: "5px" }}
              >
                <ExternalLink size={14} /> Open in new tab
              </button>
            )
          }
        />

        {fileLoading ? (
          <div style={{ padding: "32px", textAlign: "center", color: "#64748b", display: "flex", alignItems: "center", justifyContent: "center", gap: "10px" }}>
            <Loader2 size={18} className="spin" />
            <span>Loading uploaded document...</span>
          </div>
        ) : fileError || !filePreview?.url ? (
          <div
            role="alert"
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: "12px",
              padding: "16px",
              background: "#fef2f2",
              border: "1px solid #fecaca",
              borderRadius: "8px",
              color: "#991b1b"
            }}
          >
            <AlertTriangle size={20} style={{ flexShrink: 0, marginTop: "2px" }} />
            <div>
              <strong style={{ display: "block", fontSize: "14px", marginBottom: "4px" }}>
                Uploaded Document Unavailable
              </strong>
              <span style={{ fontSize: "13px", lineHeight: "1.5" }}>
                {fileError || "No uploaded file is accessible for this record in storage."}
              </span>
            </div>
          </div>
        ) : isPdf ? (
          <iframe
            src={filePreview.url}
            title={filePreview.filename}
            style={{ width: "100%", height: "640px", border: "1px solid #cbd5e1", borderRadius: "8px", background: "#ffffff" }}
          />
        ) : isImage ? (
          <div style={{ textAlign: "center", padding: "12px", background: "#f8fafc", borderRadius: "8px", border: "1px solid #e2e8f0" }}>
            <img
              src={filePreview.url}
              alt={filePreview.filename}
              style={{ maxWidth: "100%", maxHeight: "640px", borderRadius: "6px" }}
            />
          </div>
        ) : isText ? (
          <div style={{ padding: "16px", background: "#f8fafc", borderRadius: "8px", border: "1px solid #e2e8f0" }}>
            <pre
              style={{
                margin: 0,
                whiteSpace: "pre-wrap",
                fontFamily: "'Roboto Mono', ui-monospace, monospace",
                fontSize: "13px",
                lineHeight: "1.6",
                color: "#1e293b"
              }}
            >
              {textContent}
            </pre>
          </div>
        ) : (
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: "16px",
              flexWrap: "wrap",
              padding: "16px",
              background: "#f8fafc",
              borderRadius: "8px",
              border: "1px solid #e2e8f0"
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
              <FileText size={24} color="#0C1979" />
              <div>
                <strong style={{ display: "block", fontSize: "14px", color: "#0f172a" }}>
                  {filePreview.filename}
                </strong>
                <span style={{ fontSize: "12.5px", color: "#64748b" }}>
                  {document.fileSize || `${(filePreview.blob.size / 1024).toFixed(1)} KB`} · Inline browser rendering is not supported for this binary format.
                </span>
              </div>
            </div>
            <button
              type="button"
              className="primary-button btn-blue"
              onClick={handleDownloadActualFile}
            >
              <Download size={16} />
              <span>Download Uploaded File</span>
            </button>
          </div>
        )}
      </section>

      {document.content && (
        <section className="panel">
          <SectionHeader
            title="Template specification & checklist format"
            action={
              currentUser && (
                <button
                  type="button"
                  className="text-link"
                  onClick={() => setShowEditModal(true)}
                  style={{ cursor: "pointer", background: "none", border: "none", font: "inherit" }}
                >
                  Edit template content
                </button>
              )
            }
          />
          <div style={{ padding: "16px", background: "#f8fafc", borderRadius: "8px", border: "1px solid #e2e8f0" }}>
            <pre
              style={{
                margin: 0,
                whiteSpace: "pre-wrap",
                fontFamily: "'Roboto Mono', ui-monospace, monospace",
                fontSize: "13px",
                lineHeight: "1.6",
                color: "#1e293b"
              }}
            >
              {document.content}
            </pre>
          </div>
        </section>
      )}

      <section className="panel">
        <SectionHeader title="Version history" action={<NavLink className="text-link" to="/version-history">Open full history</NavLink>} />
        <VersionHistory versions={document.versions} docId={document.id} />
      </section>

      {relatedTasks.length > 0 && (
        <section className="panel">
          <SectionHeader title="Related tasks" action={<NavLink className="text-link" to="/tasks">Open task board</NavLink>} />
          <TaskTable items={relatedTasks} />
        </section>
      )}

      {showEditModal && (
        <TemplateEditModal
          template={document}
          onClose={() => setShowEditModal(false)}
          onSave={() => setShowEditModal(false)}
        />
      )}

      {showDeleteModal && (
        <Modal
          title={`Delete ${document.type === "Templates" ? "Template" : "Document"}`}
          onClose={() => setShowDeleteModal(false)}
        >
          <div style={{ padding: "6px 0" }}>
            <div style={{ display: "flex", gap: "12px", alignItems: "flex-start", marginBottom: "16px" }}>
              <div
                style={{
                  width: "40px",
                  height: "40px",
                  borderRadius: "50%",
                  background: "#fee2e2",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  color: "#dc2626",
                  flexShrink: 0
                }}
              >
                <AlertTriangle size={22} />
              </div>
              <div>
                <h4 style={{ margin: "0 0 6px 0", fontSize: "15px", color: "#0f172a" }}>
                  Confirm Permanent Deletion
                </h4>
                <p style={{ margin: 0, fontSize: "14px", color: "#475569", lineHeight: "1.5" }}>
                  Are you sure you want to permanently delete <strong>{document.name}</strong> ({document.id})? This will remove the controlled record from the library and log an audit trail entry.
                </p>
              </div>
            </div>

            <div
              className="modal-actions"
              style={{ marginTop: "24px", display: "flex", justifyContent: "flex-end", gap: "10px" }}
            >
              <button
                type="button"
                className="secondary-button"
                onClick={() => setShowDeleteModal(false)}
                disabled={deleting}
              >
                Cancel
              </button>
              <button
                type="button"
                className="primary-button btn-red"
                disabled={deleting}
                onClick={handleDelete}
              >
                <span>{deleting ? "Deleting..." : "Delete Permanently"}</span>
              </button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
