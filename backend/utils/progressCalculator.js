/**
 * Utility for calculating dynamic, database-driven QMS progress
 * Used by backend API and frontend AppContext for identical, verifiable results.
 */

export const parseItemDate = (item) => {
  if (!item) return new Date();
  const candidates = [
    item.closedAt,
    item.closureDate,
    item.scheduledDate,
    item.date,
    item.updatedAt,
    item.createdAt,
    item.updated,
    item.timestamp
  ];

  for (const c of candidates) {
    if (!c) continue;
    if (typeof c === 'number') {
      const d = new Date(c);
      if (!isNaN(d.getTime())) return d;
    }
    if (typeof c === 'string') {
      // Handles YYYY-MM-DD or ISO strings or DD MMM YYYY
      const parsed = Date.parse(c);
      if (!isNaN(parsed)) return new Date(parsed);
      // Try YYYY-MM-DD extracted
      const match = c.match(/(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
      if (match) {
        return new Date(parseInt(match[1]), parseInt(match[2]) - 1, parseInt(match[3]));
      }
    }
    if (c instanceof Date && !isNaN(c.getTime())) return c;
  }
  return new Date();
};

export const parseCompletionDate = (item) => {
  if (!item) return new Date();
  const candidates = [
    item.closedAt,
    item.closureDate,
    item.updatedAt,
    item.scheduledDate,
    item.date,
    item.createdAt
  ];

  for (const c of candidates) {
    if (!c) continue;
    const parsed = Date.parse(c);
    if (!isNaN(parsed)) return new Date(parsed);
    if (typeof c === 'number') {
      const d = new Date(c);
      if (!isNaN(d.getTime())) return d;
    }
  }
  return parseItemDate(item);
};

export const isProcessCompleted = (item, type) => {
  if (!item) return false;
  switch (type) {
    case 'mrm':
      return (
        item.stage >= 4 ||
        ['Approved', 'Approved by Trust Head', 'Completed', 'MoM Uploaded'].includes(item.status) ||
        !!item.momFile ||
        !!item.momFileUrl
      );
    case 'process':
      return item.status === 'Completed' || item.status === 'Verified' || item.progress === 100;
    case 'document':
      return ['Approved', 'Current', 'Active'].includes(item.status);
    case 'task':
      return item.status === 'Completed';
    case 'audit':
      return item.stage >= 6 || ['Completed', 'Closed', 'Closed & Conforming'].includes(item.status);
    case 'externalaudit':
      return item.stage >= 5 || ['Completed & Closed (ISO 9001 Certified)', 'Closed'].includes(item.status);
    default:
      return false;
  }
};

export const isAuditCompliant = (item, type) => {
  if (!item) return false;
  switch (type) {
    case 'audit':
      return item.stage === 7 || ['Completed', 'Closed', 'Closed & Conforming'].includes(item.status);
    case 'externalaudit':
      return (
        item.stage >= 5 ||
        ['Completed & Closed (ISO 9001 Certified)', 'Closed'].includes(item.status) ||
        (item.ncClosure && item.ncClosure.closed)
      );
    default:
      return false;
  }
};

/**
 * Calculates progress percentages at a specific cutoff date
 */
export const calculateAtCutoff = (allItems, allAudits, cutoffDate) => {
  // 1. Process Completion
  const applicableActivities = allItems.filter((i) => {
    const d = parseItemDate(i);
    return d <= cutoffDate;
  });

  const completedActivities = applicableActivities.filter((i) => {
    if (!isProcessCompleted(i, i._type)) return false;
    const cDate = parseCompletionDate(i);
    return cDate <= cutoffDate;
  });

  // 2. Audit Compliance
  const applicableAudits = allAudits.filter((i) => {
    const d = parseItemDate(i);
    return d <= cutoffDate;
  });

  const compliantAudits = applicableAudits.filter((i) => {
    if (!isAuditCompliant(i, i._type)) return false;
    const cDate = parseCompletionDate(i);
    return cDate <= cutoffDate;
  });

  // Calculate percentages
  const processPct = applicableActivities.length > 0
    ? Math.round((completedActivities.length / applicableActivities.length) * 100)
    : 0;

  const auditPct = applicableAudits.length > 0
    ? Math.round((compliantAudits.length / applicableAudits.length) * 100)
    : 0;

  return {
    processPct,
    auditPct,
    completedCount: completedActivities.length,
    totalCount: applicableActivities.length,
    compliantAuditCount: compliantAudits.length,
    totalAuditCount: applicableAudits.length
  };
};

/**
 * Computes wave chart dataset series for all supported time filters
 */
export const computeAllProgressDatasets = ({
  mrms = [],
  audits = [],
  externalAudits = [],
  processes = [],
  documents = [],
  tasks = []
}) => {
  const allItems = [
    ...mrms.map((i) => ({ ...i, _type: 'mrm' })),
    ...processes.map((i) => ({ ...i, _type: 'process' })),
    ...documents.map((i) => ({ ...i, _type: 'document' })),
    ...tasks.map((i) => ({ ...i, _type: 'task' })),
    ...audits.map((i) => ({ ...i, _type: 'audit' })),
    ...externalAudits.map((i) => ({ ...i, _type: 'externalaudit' }))
  ];

  const allAuditItems = [
    ...audits.map((i) => ({ ...i, _type: 'audit' })),
    ...externalAudits.map((i) => ({ ...i, _type: 'externalaudit' }))
  ];

  // Base date reference: default to current date (e.g. Nov 2026 or system date)
  const refDate = new Date();
  const year = refDate.getFullYear();
  const month = refDate.getMonth(); // 0-indexed (10 = Nov)

  // -------------------------------------------------------------------------
  // 1. THIS MONTH (W1, W2, W3, W4)
  // -------------------------------------------------------------------------
  const daysInCurrentMonth = new Date(year, month + 1, 0).getDate();
  const thisMonthCutoffs = [
    { label: 'W1', date: new Date(year, month, 7, 23, 59, 59) },
    { label: 'W2', date: new Date(year, month, 14, 23, 59, 59) },
    { label: 'W3', date: new Date(year, month, 21, 23, 59, 59) },
    { label: 'W4', date: new Date(year, month, daysInCurrentMonth, 23, 59, 59) }
  ];

  const thisMonthData = thisMonthCutoffs.map((bucket) => {
    return calculateAtCutoff(allItems, allAuditItems, bucket.date);
  });

  const latestMonthProcess = thisMonthData[thisMonthData.length - 1].processPct;
  const latestMonthAudit = thisMonthData[thisMonthData.length - 1].auditPct;
  const thisMonthMetric = (latestMonthProcess > 0 || latestMonthAudit > 0)
    ? `${((latestMonthProcess + latestMonthAudit) / 2).toFixed(1)}%`
    : '0%';

  // -------------------------------------------------------------------------
  // 2. LAST MONTH (W1, W2, W3, W4 of previous month)
  // -------------------------------------------------------------------------
  const lastMonthYear = month === 0 ? year - 1 : year;
  const lastMonthIdx = month === 0 ? 11 : month - 1;
  const daysInLastMonth = new Date(lastMonthYear, lastMonthIdx + 1, 0).getDate();
  const lastMonthCutoffs = [
    { label: 'W1', date: new Date(lastMonthYear, lastMonthIdx, 7, 23, 59, 59) },
    { label: 'W2', date: new Date(lastMonthYear, lastMonthIdx, 14, 23, 59, 59) },
    { label: 'W3', date: new Date(lastMonthYear, lastMonthIdx, 21, 23, 59, 59) },
    { label: 'W4', date: new Date(lastMonthYear, lastMonthIdx, daysInLastMonth, 23, 59, 59) }
  ];

  const lastMonthData = lastMonthCutoffs.map((bucket) => {
    return calculateAtCutoff(allItems, allAuditItems, bucket.date);
  });

  const latestLastMonthProcess = lastMonthData[lastMonthData.length - 1].processPct;
  const latestLastMonthAudit = lastMonthData[lastMonthData.length - 1].auditPct;
  const lastMonthMetric = (latestLastMonthProcess > 0 || latestLastMonthAudit > 0)
    ? `${((latestLastMonthProcess + latestLastMonthAudit) / 2).toFixed(1)}%`
    : '0%';

  // -------------------------------------------------------------------------
  // 3. THIS QUARTER (Months of current quarter, e.g. Q4: Oct, Nov, Dec)
  // -------------------------------------------------------------------------
  const quarterIdx = Math.floor(month / 3);
  const qStartMonth = quarterIdx * 3;
  const monthShortNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const quarterCutoffs = [0, 1, 2].map((offset) => {
    const m = qStartMonth + offset;
    const lastDay = new Date(year, m + 1, 0).getDate();
    return {
      label: monthShortNames[m],
      date: new Date(year, m, lastDay, 23, 59, 59)
    };
  });

  const quarterData = quarterCutoffs.map((bucket) => {
    return calculateAtCutoff(allItems, allAuditItems, bucket.date);
  });

  const latestQuarterProcess = quarterData[quarterData.length - 1].processPct;
  const latestQuarterAudit = quarterData[quarterData.length - 1].auditPct;
  const quarterMetric = (latestQuarterProcess > 0 || latestQuarterAudit > 0)
    ? `${((latestQuarterProcess + latestQuarterAudit) / 2).toFixed(1)}%`
    : '0%';

  // -------------------------------------------------------------------------
  // 4. THIS YEAR (Months of the year)
  // -------------------------------------------------------------------------
  const yearCutoffs = [];
  const maxMonth = Math.max(month, 7); // At least show Jan..Aug or up to current month
  for (let m = 0; m <= maxMonth && m < 12; m++) {
    const lastDay = new Date(year, m + 1, 0).getDate();
    yearCutoffs.push({
      label: monthShortNames[m],
      date: new Date(year, m, lastDay, 23, 59, 59)
    });
  }

  const yearData = yearCutoffs.map((bucket) => {
    return calculateAtCutoff(allItems, allAuditItems, bucket.date);
  });

  const latestYearProcess = yearData[yearData.length - 1].processPct;
  const latestYearAudit = yearData[yearData.length - 1].auditPct;
  const yearMetric = (latestYearProcess > 0 || latestYearAudit > 0)
    ? `${((latestYearProcess + latestYearAudit) / 2).toFixed(1)}%`
    : '0%';

  return {
    "This Month": {
      months: thisMonthCutoffs.map((c) => c.label),
      series1: thisMonthData.map((d) => d.processPct),
      series2: thisMonthData.map((d) => d.auditPct),
      primaryMetric: thisMonthMetric,
      primaryLabel: "Monthly Active Progress",
      details: thisMonthData
    },
    "Last Month": {
      months: lastMonthCutoffs.map((c) => c.label),
      series1: lastMonthData.map((d) => d.processPct),
      series2: lastMonthData.map((d) => d.auditPct),
      primaryMetric: lastMonthMetric,
      primaryLabel: "Last Month Active Progress",
      details: lastMonthData
    },
    "This Quarter": {
      months: quarterCutoffs.map((c) => c.label),
      series1: quarterData.map((d) => d.processPct),
      series2: quarterData.map((d) => d.auditPct),
      primaryMetric: quarterMetric,
      primaryLabel: `Q${quarterIdx + 1} Cumulative Progress`,
      details: quarterData
    },
    "This Year": {
      months: yearCutoffs.map((c) => c.label),
      series1: yearData.map((d) => d.processPct),
      series2: yearData.map((d) => d.auditPct),
      primaryMetric: yearMetric,
      primaryLabel: "Quality Performance Index",
      details: yearData
    }
  };
};

export default {
  parseItemDate,
  parseCompletionDate,
  isProcessCompleted,
  isAuditCompliant,
  calculateAtCutoff,
  computeAllProgressDatasets
};
