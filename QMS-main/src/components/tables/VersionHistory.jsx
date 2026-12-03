import React from "react";
import { Eye } from "lucide-react";
import StatusBadge from "../common/StatusBadge";
import { useApp } from "../../context/AppContext";

export default function VersionHistory({ versions = [], docId }) {
  const { fetchDocumentFile } = useApp();

  const handleViewVersion = async () => {
    try {
      const file = await fetchDocumentFile(docId, { inline: true });
      window.open(file.url, "_blank", "noopener,noreferrer");
      setTimeout(() => URL.revokeObjectURL(file.url), 60000);
    } catch (err) {
      alert(err.message || "The uploaded document file is unavailable or missing.");
    }
  };

  return (
    <div className="version-list">
      {(versions || []).map((version) => (
        <div className="version-row" key={version.version}>
          <div className="version-number">v{version.version}</div>
          <div>
            <strong>Version {version.version}</strong>
            <small>
              {version.date} · {version.author}
              {version.notes ? ` — ${version.notes}` : ""}
            </small>
          </div>
          <StatusBadge status={version.status} />
          {docId && (
            <button
              type="button"
              className="row-action"
              onClick={handleViewVersion}
              style={{ cursor: "pointer" }}
            >
              <Eye size={15} /> View
            </button>
          )}
        </div>
      ))}
    </div>
  );
}

