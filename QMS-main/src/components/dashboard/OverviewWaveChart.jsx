import React, { useState } from "react";
import { ChevronDown } from "lucide-react";
import { useApp } from "../../context/AppContext";

export const FILTER_OPTIONS = ["This Month", "Last Month", "This Quarter", "This Year"];

export default function OverviewWaveChart({
  title = "Quality Performance Index",
  metric = null,
  data = null,
  datasets = null,
  defaultPeriod = "This Month"
}) {
  const { waveDatasets, dashboardStats } = useApp ? useApp() : {};
  const [selectedFilter, setSelectedFilter] = useState(defaultPeriod || "This Month");
  const [hoverIndex, setHoverIndex] = useState(null);
  const [filterOpen, setFilterOpen] = useState(false);

  // Active dataset pool: prop override -> context dynamic waveDatasets -> server stats -> empty fallback
  const activePool = datasets || waveDatasets || dashboardStats?.allWaveDatasets || {};
  const currentData =
    activePool[selectedFilter] ||
    (data && Array.isArray(data.months) && data.months.length > 0 ? data : null) ||
    activePool["This Month"] || {
      months: ["W1", "W2", "W3", "W4"],
      series1: [0, 0, 0, 0],
      series2: [0, 0, 0, 0],
      primaryMetric: "0%",
      primaryLabel: "Monthly Active Progress"
    };

  const {
    months = ["W1", "W2", "W3", "W4"],
    series1 = [0, 0, 0, 0],
    series2 = [0, 0, 0, 0],
    primaryMetric,
    primaryLabel
  } = currentData;

  const hasData =
    Array.isArray(months) &&
    months.length > 0 &&
    (series1.some((v) => typeof v === "number" && v > 0) ||
      series2.some((v) => typeof v === "number" && v > 0) ||
      (currentData.details && currentData.details.some((d) => d.totalCount > 0)));

  // Chart coordinate space
  const svgWidth = 680;
  const svgHeight = 230;
  const padLeft = 40;
  const padRight = 20;
  const padTop = 20;
  const padBottom = 35;

  const chartW = svgWidth - padLeft - padRight;
  const chartH = svgHeight - padTop - padBottom;

  // Dynamic Y-axis scale to cleanly render any progress values while preserving default 50-100 range
  const allVals = [...series1, ...series2].filter((v) => typeof v === "number" && !isNaN(v));
  const minVal = allVals.length > 0 ? Math.min(...allVals) : 50;
  const maxVal = allVals.length > 0 ? Math.max(...allVals) : 100;

  const yMin = minVal < 45 ? Math.max(0, Math.floor(minVal / 10) * 10) : 50;
  const yMax = maxVal > 95 ? 100 : Math.max(100, Math.ceil(maxVal / 10) * 10);
  const ySpan = Math.max(1, yMax - yMin);

  const yTicks =
    yMin === 50 && yMax === 100
      ? [99, 90, 81, 72, 63, 54]
      : [yMax, Math.round(yMin + ySpan * 0.8), Math.round(yMin + ySpan * 0.6), Math.round(yMin + ySpan * 0.4), Math.round(yMin + ySpan * 0.2), yMin];

  // Convert data points to SVG coordinates with boundary protection
  const points1 = series1.map((val, idx) => {
    const x = padLeft + (idx / Math.max(1, months.length - 1)) * chartW;
    const clampedVal = Math.max(yMin, Math.min(yMax, val || 0));
    const y = padTop + chartH - ((clampedVal - yMin) / ySpan) * chartH;
    return { x, y, val };
  });

  const points2 = series2.map((val, idx) => {
    const x = padLeft + (idx / Math.max(1, months.length - 1)) * chartW;
    const clampedVal = Math.max(yMin, Math.min(yMax, val || 0));
    const y = padTop + chartH - ((clampedVal - yMin) / ySpan) * chartH;
    return { x, y, val };
  });

  // Smooth cubic Bezier spline path generator
  const createSmoothPath = (pts) => {
    if (!pts.length) return "";
    let d = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i === 0 ? 0 : i - 1];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[i + 2] || p2;

      const cp1x = p1.x + (p2.x - p0.x) / 5;
      const cp1y = p1.y + (p2.y - p0.y) / 5;
      const cp2x = p2.x - (p3.x - p1.x) / 5;
      const cp2y = p2.y - (p3.y - p1.y) / 5;

      d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
    }
    return d;
  };

  const linePath1 = createSmoothPath(points1);
  const linePath2 = createSmoothPath(points2);

  const bottomY = padTop + chartH;
  const areaPath1 = points1.length > 0
    ? `${linePath1} L ${points1[points1.length - 1].x.toFixed(1)} ${bottomY} L ${points1[0].x.toFixed(1)} ${bottomY} Z`
    : "";
  const areaPath2 = points2.length > 0
    ? `${linePath2} L ${points2[points2.length - 1].x.toFixed(1)} ${bottomY} L ${points2[0].x.toFixed(1)} ${bottomY} Z`
    : "";

  const handleMouseMove = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const clientX = e.clientX - rect.left;
    const ratio = Math.max(0, Math.min(1, (clientX - (padLeft / svgWidth) * rect.width) / ((chartW / svgWidth) * rect.width)));
    const idx = Math.round(ratio * (months.length - 1));
    if (idx >= 0 && idx < months.length) {
      setHoverIndex(idx);
    }
  };

  const activeIdx = hoverIndex !== null ? hoverIndex : Math.max(0, points1.length - 1);
  const activePt1 = points1[activeIdx] || { x: 0, y: 0, val: 0 };
  const activePt2 = points2[activeIdx] || { x: 0, y: 0, val: 0 };

  const currentYear = new Date().getFullYear();

  return (
    <div className="overview-wave-chart-card">
      {/* Top Header */}
      <div className="wave-chart-header">
        <div className="wave-chart-title-group">
          <strong className="wave-chart-metric">{primaryMetric || metric || "0%"}</strong>
          <span className="wave-chart-subtitle">{primaryLabel || title}</span>
        </div>

        {/* Legend */}
        <div className="wave-chart-legend">
          <div className="wave-legend-item">
            <span className="wave-legend-dot primary" />
            <span className="wave-legend-label">Process Completion</span>
          </div>
          <div className="wave-legend-item">
            <span className="wave-legend-dot secondary" />
            <span className="wave-legend-label">Audit Compliance</span>
          </div>
        </div>

        {/* Filter Dropdown */}
        <div className="wave-filter-wrapper">
          <button
            type="button"
            className="wave-filter-btn"
            onClick={() => setFilterOpen((prev) => !prev)}
            aria-expanded={filterOpen}
          >
            <span>{selectedFilter}</span>
            <ChevronDown size={14} className={filterOpen ? "rotated" : ""} />
          </button>

          {filterOpen && (
            <div className="wave-filter-dropdown">
              {FILTER_OPTIONS.map((filterKey) => (
                <button
                  type="button"
                  key={filterKey}
                  className={`wave-filter-option ${selectedFilter === filterKey ? "active" : ""}`}
                  onClick={() => {
                    setSelectedFilter(filterKey);
                    setFilterOpen(false);
                    setHoverIndex(null);
                  }}
                >
                  {filterKey}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* SVG Wave Chart Area */}
      <div
        className="wave-chart-svg-container"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIndex(null)}
      >
        {hasData ? (
          <>
            <svg
              viewBox={`0 0 ${svgWidth} ${svgHeight}`}
              className="wave-chart-svg"
              preserveAspectRatio="none"
            >
              <defs>
                {/* Primary Wave Gradient (Royal Blue) */}
                <linearGradient id="primaryWaveGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#384FB8" stopOpacity="0.28" />
                  <stop offset="60%" stopColor="#384FB8" stopOpacity="0.08" />
                  <stop offset="100%" stopColor="#384FB8" stopOpacity="0.0" />
                </linearGradient>

                {/* Secondary Wave Gradient (Cyan / Teal) */}
                <linearGradient id="secondaryWaveGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#06B6D4" stopOpacity="0.24" />
                  <stop offset="70%" stopColor="#06B6D4" stopOpacity="0.06" />
                  <stop offset="100%" stopColor="#06B6D4" stopOpacity="0.0" />
                </linearGradient>
              </defs>

              {/* Horizontal Gridlines and Y-Ticks */}
              {yTicks.map((tickVal) => {
                const y = padTop + chartH - ((tickVal - yMin) / ySpan) * chartH;
                return (
                  <g key={tickVal} className="wave-grid-group">
                    <text
                      x={padLeft - 10}
                      y={y + 3.5}
                      textAnchor="end"
                      className="wave-y-tick"
                    >
                      {tickVal}
                    </text>
                    <line
                      x1={padLeft}
                      y1={y}
                      x2={padLeft + chartW}
                      y2={y}
                      stroke="#E2E8F0"
                      strokeWidth="1"
                      strokeDasharray="4 4"
                    />
                  </g>
                );
              })}

              {/* Area Fills */}
              {areaPath1 && <path d={areaPath1} fill="url(#primaryWaveGrad)" />}
              {areaPath2 && <path d={areaPath2} fill="url(#secondaryWaveGrad)" />}

              {/* Smooth Wave Lines */}
              {linePath1 && (
                <path
                  d={linePath1}
                  fill="none"
                  stroke="#384FB8"
                  strokeWidth="2.8"
                  strokeLinecap="round"
                />
              )}
              {linePath2 && (
                <path
                  d={linePath2}
                  fill="none"
                  stroke="#06B6D4"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
              )}

              {/* Vertical Guide Line on Hover */}
              {hoverIndex !== null && activePt1 && (
                <line
                  x1={activePt1.x}
                  y1={padTop}
                  x2={activePt1.x}
                  y2={bottomY}
                  stroke="#94A3B8"
                  strokeWidth="1.2"
                  strokeDasharray="3 3"
                />
              )}

              {/* Data Points on Curves */}
              {points1.map((pt, idx) => (
                <circle
                  key={`pt1-${idx}`}
                  cx={pt.x}
                  cy={pt.y}
                  r={hoverIndex === idx ? 5 : 3.5}
                  fill="#ffffff"
                  stroke="#384FB8"
                  strokeWidth={hoverIndex === idx ? 3 : 2}
                  style={{ transition: "all 0.15s ease" }}
                />
              ))}

              {points2.map((pt, idx) => (
                <circle
                  key={`pt2-${idx}`}
                  cx={pt.x}
                  cy={pt.y}
                  r={hoverIndex === idx ? 5 : 3}
                  fill="#ffffff"
                  stroke="#06B6D4"
                  strokeWidth={hoverIndex === idx ? 3 : 2}
                  style={{ transition: "all 0.15s ease" }}
                />
              ))}

              {/* X-Axis Month / Week Labels */}
              {points1.map((pt, idx) => (
                <text
                  key={`label-${idx}`}
                  x={pt.x}
                  y={bottomY + 18}
                  textAnchor="middle"
                  className={`wave-x-tick ${hoverIndex === idx ? "active" : ""}`}
                >
                  {months[idx]}
                </text>
              ))}
            </svg>

            {/* Floating Tooltip Box */}
            {hoverIndex !== null && activePt1 && activePt2 && (
              <div
                className="wave-chart-tooltip"
                style={{
                  left: `${(activePt1.x / svgWidth) * 100}%`,
                  top: `${(Math.min(activePt1.y, activePt2.y) / svgHeight) * 100 - 18}%`
                }}
              >
                <strong className="tooltip-title">
                  {months[activeIdx]} {currentYear}
                </strong>
                <div className="tooltip-row primary">
                  <span className="dot" />
                  <span>Process:</span>
                  <strong>{activePt1.val}%</strong>
                </div>
                <div className="tooltip-row secondary">
                  <span className="dot" />
                  <span>Audit:</span>
                  <strong>{activePt2.val}%</strong>
                </div>
              </div>
            )}
          </>
        ) : (
          <div
            style={{
              height: `${svgHeight}px`,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: "6px",
              color: "#64748b"
            }}
          >
            <p style={{ margin: 0, fontSize: "14px", fontWeight: "600", color: "#050B3B" }}>
              No Recorded Activity for {selectedFilter}
            </p>
            <span style={{ fontSize: "12px", color: "#94a3b8" }}>
              Completed activities and audit compliance verifications will automatically populate this timeline.
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
