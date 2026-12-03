import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, useRef } from "react";
import { authService } from "../services/authService";
import { documentService } from "../services/documentService";
import { taskService } from "../services/taskService";
import { notificationService } from "../services/notificationService";
import { processService } from "../services/processService";
import { userService } from "../services/userService";
import { dashboardService } from "../services/dashboardService";
import { mrmService, sortMRMs } from "../services/mrmService";
import { auditService, sortAudits } from "../services/auditService";
import {
  externalAuditService,
  sortExternalAudits
} from "../services/externalAuditService";
import { computeAllProgressDatasets } from "../utils/progressCalculator";
import {
  broadcastSyncInvalidation,
  isAuthExpiredError,
  isConflictError,
  subscribeSyncInvalidation
} from "../utils/apiError";

const roles = {
  Head: "Trust Head",
  head: "Trust Head",
  qm: "QMS Coordinator",
  owner: "Course Coordinator",
  auditor: "Internal Auditor",
  employee: "Employee"
};

const AppContext = createContext(null);

export function useApp() {
  const context = useContext(AppContext);
  if (!context) {
    return {};
  }
  return context;
}

// Preserve real user identity from MongoDB
const sanitizeUserIdentity = (user) => {
  if (!user) return null;
  const roleNameMap = {
    Head: "Trust Head",
    head: "Trust Head",
    qm: "QMS Coordinator",
    owner: "Course Coordinator",
    auditor: "Internal Auditor",
    employee: "Employee"
  };
  const roleName = user.roleTitle || roleNameMap[user.role] || roles[user.role] || user.role || "User";
  const initials = user.initials || (user.name ? user.name.split(" ").map((w) => w[0]).join("").slice(0, 2).toUpperCase() : "QM");

  return {
    ...user,
    name: user.name || roleName,
    roleTitle: roleName,
    initials
  };
};

export function AppProvider({ children }) {
  const [currentUser, setCurrentUser] = useState(() => {
    try {
      const savedUser = localStorage.getItem("qms_user");
      if (!savedUser) return null;
      const parsed = JSON.parse(savedUser);
      const clean = sanitizeUserIdentity(parsed);
      localStorage.setItem("qms_user", JSON.stringify(clean));
      return clean;
    } catch {
      return null;
    }
  });

  const [token, setToken] = useState(() => localStorage.getItem("qms_token") || null);
  const [documents, setDocuments] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [processes, setProcesses] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [usersList, setUsersList] = useState([]);
  const [mrmList, setMrmList] = useState([]);
  const [auditList, setAuditList] = useState([]);
  const [externalAuditList, setExternalAuditList] = useState([]);
  const [activities, setActivities] = useState([]);
  const [headOverview, setHeadOverview] = useState(null);
  const [dashboardStats, setDashboardStats] = useState(null);
  const [loading, setLoading] = useState(false);
  const [isRealtimeConnected, setIsRealtimeConnected] = useState(false);
  const [lastSyncTime, setLastSyncTime] = useState(() => new Date());

  const refreshInFlightRef = useRef(null);
  const refreshQueuedRef = useRef(false);
  const refreshDebounceTimerRef = useRef(null);
  const tokenRef = useRef(token);
  tokenRef.current = token;

  // Dynamic, database-driven wave datasets calculated from all QMS modules in real-time
  const waveDatasets = useMemo(() => {
    return computeAllProgressDatasets({
      mrms: mrmList,
      audits: auditList,
      externalAudits: externalAuditList,
      processes,
      documents,
      tasks
    });
  }, [mrmList, auditList, externalAuditList, processes, documents, tasks]);

  const logout = useCallback(() => {
    if (refreshDebounceTimerRef.current) {
      clearTimeout(refreshDebounceTimerRef.current);
      refreshDebounceTimerRef.current = null;
    }
    refreshQueuedRef.current = false;
    authService.logout();
    setCurrentUser(null);
    setToken(null);
    setIsRealtimeConnected(false);
    setDocuments([]);
    setTasks([]);
    setNotifications([]);
    setProcesses([]);
    setEmployees([]);
    setUsersList([]);
    setMrmList([]);
    setAuditList([]);
    setExternalAuditList([]);
    setActivities([]);
    setHeadOverview(null);
    setDashboardStats(null);
    localStorage.removeItem("qms_user");
    localStorage.removeItem("qms_token");
  }, []);

  // Silent background fetch with in-flight deduplication and single queued follow-up pass
  const silentRefresh = useCallback(async () => {
    const activeToken =
      tokenRef.current || (typeof localStorage !== "undefined" ? localStorage.getItem("qms_token") : null);
    if (!activeToken) return;

    if (refreshInFlightRef.current) {
      refreshQueuedRef.current = true;
      return refreshInFlightRef.current;
    }

    const executeRefresh = async () => {
      try {
        const results = await Promise.allSettled([
          documentService.fetchDocuments({}, activeToken),
          taskService.fetchTasks({}, activeToken),
          notificationService.fetchNotifications(activeToken),
          processService.fetchProcesses(activeToken),
          processService.fetchEmployees(activeToken),
          processService.fetchActivities(20, activeToken),
          processService.fetchHeadOverview(activeToken),
          userService.fetchUsers(activeToken),
          mrmService.fetchMRMs(activeToken, currentUser?.role),
          auditService.fetchAudits(activeToken),
          externalAuditService.fetchExternalAudits(activeToken, currentUser?.role),
          dashboardService.getStats(activeToken)
        ]);

        const authExpired = results.some(
          (r) => r.status === "rejected" && isAuthExpiredError(r.reason)
        );
        if (authExpired) {
          logout();
          return;
        }

        const [
          docs,
          tsks,
          notifs,
          procs,
          emps,
          acts,
          headData,
          liveUsers,
          liveMRMs,
          liveAudits,
          liveExternalAudits,
          statsData
        ] = results;

        if (docs.status === "fulfilled" && Array.isArray(docs.value)) {
          setDocuments(docs.value);
        }
        if (tsks.status === "fulfilled" && Array.isArray(tsks.value)) {
          setTasks(tsks.value);
        }
        if (notifs.status === "fulfilled" && Array.isArray(notifs.value?.notifications)) {
          setNotifications(notifs.value.notifications);
        }
        if (procs.status === "fulfilled" && Array.isArray(procs.value)) {
          setProcesses(procs.value);
        }
        if (emps.status === "fulfilled" && Array.isArray(emps.value)) {
          setEmployees(emps.value);
        }
        if (acts.status === "fulfilled" && Array.isArray(acts.value)) {
          setActivities(acts.value);
        }
        if (headData.status === "fulfilled" && headData.value) {
          setHeadOverview(headData.value);
        }
        if (liveUsers.status === "fulfilled" && Array.isArray(liveUsers.value)) {
          setUsersList(liveUsers.value);
        }
        if (liveMRMs.status === "fulfilled" && Array.isArray(liveMRMs.value)) {
          setMrmList(sortMRMs(liveMRMs.value));
        }
        if (liveAudits.status === "fulfilled" && Array.isArray(liveAudits.value)) {
          setAuditList(sortAudits(liveAudits.value));
        }
        if (liveExternalAudits.status === "fulfilled" && Array.isArray(liveExternalAudits.value)) {
          setExternalAuditList(sortExternalAudits(liveExternalAudits.value));
        }
        if (statsData.status === "fulfilled" && statsData.value) {
          setDashboardStats(statsData.value);
        }
        setLastSyncTime(new Date());
      } catch (err) {
        console.warn("Silent sync notice:", err);
      } finally {
        refreshInFlightRef.current = null;
        if (refreshQueuedRef.current) {
          refreshQueuedRef.current = false;
          void silentRefresh();
        }
      }
    };

    const runPromise = executeRefresh();
    refreshInFlightRef.current = runPromise;
    return runPromise;
  }, [currentUser?.role, logout]);

  const scheduleSilentRefresh = useCallback(
    (delayMs = 200) => {
      if (refreshDebounceTimerRef.current) {
        clearTimeout(refreshDebounceTimerRef.current);
      }
      refreshDebounceTimerRef.current = setTimeout(() => {
        refreshDebounceTimerRef.current = null;
        void silentRefresh();
      }, delayMs);
    },
    [silentRefresh]
  );

  // Initial and manual refresh with loading indicator
  const refreshData = useCallback(async () => {
    setLoading(true);
    try {
      await silentRefresh();
    } finally {
      setLoading(false);
    }
  }, [silentRefresh]);

  // Synchronize session against MongoDB and load data on mount or token change
  useEffect(() => {
    if (!token) return undefined;

    let cancelled = false;
    if (!currentUser) {
      const cached = (() => {
        try {
          return JSON.parse(localStorage.getItem("qms_user") || "null");
        } catch {
          return null;
        }
      })();
      if (cached) {
        setCurrentUser(sanitizeUserIdentity(cached));
      }
    }

    authService
      .getMe(token)
      .then((res) => {
        if (!cancelled && res?.user) {
          const clean = sanitizeUserIdentity(res.user);
          setCurrentUser(clean);
          localStorage.setItem("qms_user", JSON.stringify(clean));
        }
      })
      .catch((err) => {
        if (!cancelled && isAuthExpiredError(err)) {
          logout();
        }
      });

    void refreshData();
    return () => {
      cancelled = true;
    };
  }, [token, currentUser?.role, refreshData, logout]);

  // Real-Time EventSource (localhost) + serverless polling & focus/visibility refresh
  useEffect(() => {
    const activeToken = token || (typeof localStorage !== "undefined" ? localStorage.getItem("qms_token") : null);
    if (!activeToken) {
      setIsRealtimeConnected(false);
      return undefined;
    }

    let sse = null;
    let heartbeat = null;

    const isLocalHost =
      typeof window !== "undefined" &&
      (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");

    if (isLocalHost && typeof EventSource !== "undefined") {
      try {
        sse = new EventSource("/api/realtime/stream");

        sse.onopen = () => {
          setIsRealtimeConnected(true);
        };

        sse.onmessage = (event) => {
          try {
            const data = JSON.parse(event.data);
            if (data.type !== "HEARTBEAT") {
              scheduleSilentRefresh(400);
            }
          } catch {
            scheduleSilentRefresh(400);
          }
        };

        sse.onerror = () => {
          setIsRealtimeConnected(false);
        };
      } catch {
        setIsRealtimeConnected(false);
      }
    } else {
      setIsRealtimeConnected(false);
    }

    // Serverless-compatible background polling (30s when tab visible)
    heartbeat = setInterval(() => {
      if (typeof document === "undefined" || !document.hidden) {
        scheduleSilentRefresh(0);
      }
    }, 30000);

    const handleFocus = () => scheduleSilentRefresh(100);
    const handleVisibilityChange = () => {
      if (typeof document !== "undefined" && !document.hidden) {
        scheduleSilentRefresh(100);
      }
    };

    window.addEventListener("focus", handleFocus);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", handleVisibilityChange);
    }

    return () => {
      if (sse) sse.close();
      if (heartbeat) clearInterval(heartbeat);
      window.removeEventListener("focus", handleFocus);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", handleVisibilityChange);
      }
    };
  }, [token, scheduleSilentRefresh]);

  // Cross-tab lightweight invalidation (MongoDB remains authoritative) & auth logout sync
  useEffect(() => {
    const unsubscribe = subscribeSyncInvalidation(() => {
      scheduleSilentRefresh(150);
    });

    const handleStorageChange = (e) => {
      if (e.key === "qms_token" && !e.newValue) {
        logout();
      }
    };

    window.addEventListener("storage", handleStorageChange);

    return () => {
      unsubscribe();
      window.removeEventListener("storage", handleStorageChange);
    };
  }, [scheduleSilentRefresh, logout]);

  // Login handler accepting user object and token from backend
  const loginUser = (user, authToken) => {
    if (!user) return;
    const clean = sanitizeUserIdentity(user);
    try {
      localStorage.setItem("qms_user", JSON.stringify(clean));
      if (authToken) {
        localStorage.setItem("qms_token", authToken);
      }
    } catch (e) {
      console.warn("Storage write notice:", e);
    }
    setCurrentUser(clean);
    if (authToken) {
      setToken(authToken);
    }
  };

  // Shared post-mutation reconciliation & 401/409 error handling
  const executeSyncedMutation = useCallback(
    async (entity, action, fn) => {
      try {
        const result = await fn();
        broadcastSyncInvalidation(entity, action);
        scheduleSilentRefresh(150);
        return result;
      } catch (err) {
        if (isAuthExpiredError(err)) {
          logout();
        } else if (isConflictError(err)) {
          broadcastSyncInvalidation(entity, "CONFLICT");
          scheduleSilentRefresh(50);
        }
        throw err;
      }
    },
    [logout, scheduleSilentRefresh]
  );

  // ==================== USER MANAGEMENT ACTIONS ====================
  const addUser = async (userData) => {
    try {
      return await executeSyncedMutation("user", "CREATED", async () => {
        const res = await userService.createUser(userData, token);
        const createdUser = res?.user || res;
        setUsersList((prev) => [createdUser, ...prev]);
        return res;
      });
    } catch (err) {
      console.error("addUser failed:", err);
      throw err;
    }
  };

  const updateUser = async (id, userData) => {
    try {
      return await executeSyncedMutation("user", "UPDATED", async () => {
        const updated = await userService.updateUser(id, userData, token);
        setUsersList((prev) => prev.map((u) => (u.id === id || u.employeeId === id ? updated : u)));
        return updated;
      });
    } catch (err) {
      console.error("updateUser failed:", err);
      throw err;
    }
  };

  const toggleUserStatus = async (id) => {
    try {
      return await executeSyncedMutation("user", "STATUS_UPDATED", async () => {
        const updated = await userService.toggleUserStatus(id, token);
        setUsersList((prev) => prev.map((u) => (u.id === id || u.employeeId === id ? updated : u)));
        return updated;
      });
    } catch (err) {
      console.error("toggleUserStatus failed:", err);
      throw err;
    }
  };

  const deleteUser = async (id) => {
    try {
      return await executeSyncedMutation("user", "DELETED", async () => {
        await userService.deleteUser(id, token);
        setUsersList((prev) => prev.filter((u) => u.id !== id && u.employeeId !== id));
        return true;
      });
    } catch (err) {
      console.error("deleteUser failed:", err);
      throw err;
    }
  };

  // ==================== MRM (MANAGEMENT REVIEW MEETING) ACTIONS ====================
  const addMRM = async (mrmData) => {
    try {
      return await executeSyncedMutation("mrm", "CREATED", async () => {
        const created = await mrmService.createMRM(mrmData, token);
        setMrmList((prev) => sortMRMs([created, ...prev.filter((m) => m.id !== created.id)]));
        return created;
      });
    } catch (err) {
      console.error("addMRM failed:", err);
      throw err;
    }
  };

  const scheduleMRM = async (id, scheduleData) => {
    return addMRM({ ...scheduleData, id });
  };

  const updateMRM = async (id, data) => {
    try {
      return await executeSyncedMutation("mrm", "UPDATED", async () => {
        const updated = await mrmService.updateMRM(id, data, token);
        setMrmList((prev) => sortMRMs(prev.map((m) => (m.id === id ? updated : m))));
        return updated;
      });
    } catch (err) {
      console.error("updateMRM failed:", err);
      throw err;
    }
  };

  const requestMRMApproval = async (id) => {
    try {
      return await executeSyncedMutation("mrm", "SUBMITTED_FOR_APPROVAL", async () => {
        const updated = await mrmService.requestApproval(id, token);
        setMrmList((prev) => sortMRMs(prev.map((m) => (m.id === id ? updated : m))));
        return updated;
      });
    } catch (err) {
      console.error("requestMRMApproval failed:", err);
      throw err;
    }
  };

  const approveMRM = async (id, { remarks = "" } = {}) => {
    try {
      return await executeSyncedMutation("mrm", "APPROVED", async () => {
        const updated = await mrmService.approveMRM(id, { remarks }, token);
        if (updated) {
          setMrmList((prev) => sortMRMs(prev.map((m) => (m.id === id ? updated : m))));
        }
        return updated;
      });
    } catch (err) {
      console.error("approveMRM failed:", err);
      throw err;
    }
  };

  const requestChangesMRM = async (id, remarks) => {
    try {
      return await executeSyncedMutation("mrm", "CHANGES_REQUESTED", async () => {
        const updated = await mrmService.requestChangesMRM(id, { remarks }, token);
        if (updated) {
          setMrmList((prev) => sortMRMs(prev.map((m) => (m.id === id ? updated : m))));
        }
        return updated;
      });
    } catch (err) {
      console.error("requestChangesMRM failed:", err);
      throw err;
    }
  };

  const rejectMRM = async (id, reason) => {
    try {
      return await executeSyncedMutation("mrm", "REJECTED", async () => {
        const updated = await mrmService.rejectMRM(id, { reason }, token);
        if (updated) {
          setMrmList((prev) => sortMRMs(prev.map((m) => (m.id === id ? updated : m))));
        }
        return updated;
      });
    } catch (err) {
      console.error("rejectMRM failed:", err);
      throw err;
    }
  };

  const resubmitMRM = async (id, mom, revisionNotes) => {
    try {
      return await executeSyncedMutation("mrm", "RESUBMITTED", async () => {
        const updated = await mrmService.resubmitMRM(id, { mom, revisionNotes }, token);
        if (updated) {
          setMrmList((prev) => sortMRMs(prev.map((m) => (m.id === id ? updated : m))));
        }
        return updated;
      });
    } catch (err) {
      console.error("resubmitMRM failed:", err);
      throw err;
    }
  };

  const shareMeetingEmail = async (id) => {
    try {
      return await executeSyncedMutation("mrm", "EMAIL_DISPATCHED", async () => {
        const updated = await mrmService.shareMeetingEmail(id, token);
        if (updated) {
          setMrmList((prev) => sortMRMs(prev.map((m) => (m.id === id ? updated : m))));
        }
        return updated;
      });
    } catch (err) {
      console.error("shareMeetingEmail failed:", err);
      throw err;
    }
  };

  const shareMRM = async (id) => {
    return shareMeetingEmail(id);
  };

  const uploadMoMFile = async (id, momPayload) => {
    try {
      return await executeSyncedMutation("mrm", "MOM_UPLOADED", async () => {
        const updated = await mrmService.uploadMoMFile(id, momPayload, token);
        if (updated) {
          setMrmList((prev) => sortMRMs(prev.map((m) => (m.id === id ? updated : m))));
        }
        return updated;
      });
    } catch (err) {
      console.error("uploadMoMFile failed:", err);
      throw err;
    }
  };

  const saveMoM = async (id, momData) => {
    return uploadMoMFile(id, momData);
  };

  const submitMRMForApproval = async (id) => {
    return requestMRMApproval(id);
  };

  const acknowledgeMRM = async (id) => {
    try {
      return await executeSyncedMutation("mrm", "ACKNOWLEDGED", async () => {
        const updated = await mrmService.acknowledgeMRM(id, token);
        if (updated) {
          setMrmList((prev) => sortMRMs(prev.map((m) => (m.id === id ? updated : m))));
        }
        return updated;
      });
    } catch (err) {
      console.error("acknowledgeMRM failed:", err);
      return null;
    }
  };

  // ==================== INTERNAL QUALITY AUDIT ACTIONS ====================
  const scheduleAudit = async (payload) => {
    try {
      return await executeSyncedMutation("audit", "CREATED", async () => {
        const created = await auditService.createAudit(payload, token);
        setAuditList((prev) => sortAudits([created, ...prev.filter((a) => a.id !== created.id)]));
        return created;
      });
    } catch (err) {
      console.error("scheduleAudit error:", err);
      throw err;
    }
  };

  const shareAuditSchedule = async (id) => {
    try {
      return await executeSyncedMutation("audit", "SCHEDULE_SHARED", async () => {
        const updated = await auditService.shareSchedule(id, token);
        setAuditList((prev) => sortAudits(prev.map((a) => (a.id === id ? { ...a, ...updated } : a))));
        return updated;
      });
    } catch (err) {
      console.error("shareAuditSchedule error:", err);
      throw err;
    }
  };

  const confirmAuditSchedule = async (id, remarks) => {
    try {
      return await executeSyncedMutation("audit", "SCHEDULE_CONFIRMED", async () => {
        const updated = await auditService.confirmSchedule(id, remarks, token);
        setAuditList((prev) => sortAudits(prev.map((a) => (a.id === id ? { ...a, ...updated } : a))));
        return updated;
      });
    } catch (err) {
      console.error("confirmAuditSchedule error:", err);
      throw err;
    }
  };

  const submitNoticingSheet = async (id, payload) => {
    try {
      return await executeSyncedMutation("audit", "NOTICING_SHEET_SUBMITTED", async () => {
        const updated = await auditService.submitNoticingSheet(id, payload, token);
        setAuditList((prev) => sortAudits(prev.map((a) => (a.id === id ? { ...a, ...updated } : a))));
        return updated;
      });
    } catch (err) {
      console.error("submitNoticingSheet error:", err);
      throw err;
    }
  };

  const shareNCDocs = async (id, payload) => {
    try {
      return await executeSyncedMutation("audit", "NC_DOCS_SHARED", async () => {
        const updated = await auditService.shareNCDocs(id, payload, token);
        setAuditList((prev) => sortAudits(prev.map((a) => (a.id === id ? { ...a, ...updated } : a))));
        return updated;
      });
    } catch (err) {
      console.error("shareNCDocs error:", err);
      throw err;
    }
  };

  const submitAuditeeClosure = async (id, payload) => {
    try {
      return await executeSyncedMutation("audit", "AUDITEE_CLOSED", async () => {
        const updated = await auditService.auditeeClose(id, payload, token);
        setAuditList((prev) => sortAudits(prev.map((a) => (a.id === id ? { ...a, ...updated } : a))));
        return updated;
      });
    } catch (err) {
      console.error("submitAuditeeClosure error:", err);
      throw err;
    }
  };

  const finalCloseAudit = async (id, remarks) => {
    try {
      return await executeSyncedMutation("audit", "FINAL_CLOSED", async () => {
        const updated = await auditService.finalCloseAudit(id, remarks, token);
        setAuditList((prev) => sortAudits(prev.map((a) => (a.id === id ? { ...a, ...updated } : a))));
        return updated;
      });
    } catch (err) {
      console.error("finalCloseAudit error:", err);
      throw err;
    }
  };

  // ==================== EXTERNAL QUALITY AUDIT (ISO 9001:2015) ACTIONS ====================
  const logExternalAuditSchedule = async (payload) => {
    try {
      return await executeSyncedMutation("externalAudit", "CREATED", async () => {
        const logFn = externalAuditService.logReceivedSchedule || externalAuditService.logSchedule;
        const created = await logFn.call(externalAuditService, payload, token);
        setExternalAuditList((prev) => sortExternalAudits([created, ...prev.filter((a) => a.id !== created.id)]));
        return created;
      });
    } catch (err) {
      console.error("logExternalAuditSchedule error:", err);
      throw err;
    }
  };

  const shareExternalAuditSchedule = async (id, { noticeSubject, noticeMessage } = {}) => {
    try {
      return await executeSyncedMutation("externalAudit", "SHARED", async () => {
        const shareFn = externalAuditService.shareScheduleToAll || externalAuditService.shareSchedule;
        const updated = await shareFn.call(externalAuditService, id, { noticeSubject, noticeMessage }, token);
        if (updated) {
          setExternalAuditList((prev) =>
            sortExternalAudits(prev.map((a) => (a.id === id ? { ...a, ...updated } : a)))
          );
        }
        return updated;
      });
    } catch (err) {
      console.error("shareExternalAuditSchedule error:", err);
      throw err;
    }
  };

  const uploadExternalAuditNCDocs = async (id, ncData) => {
    try {
      return await executeSyncedMutation("externalAudit", "NC_UPLOADED", async () => {
        const updated = await externalAuditService.uploadNCDocs(id, ncData, token);
        if (updated) {
          setExternalAuditList((prev) =>
            sortExternalAudits(prev.map((a) => (a.id === id ? { ...a, ...updated } : a)))
          );
        }
        return updated;
      });
    } catch (err) {
      console.error("uploadExternalAuditNCDocs error:", err);
      throw err;
    }
  };

  const downloadExternalAuditNCDoc = (id) => {
    return externalAuditService.downloadNCDocument(id, token);
  };

  const closeCourseCoordinatorNC = async (id, resolutionData = {}) => {
    try {
      return await executeSyncedMutation("externalAudit", "NC_CLOSED", async () => {
        const updated = await externalAuditService.closeCourseCoordinatorNC(id, resolutionData, token);
        if (updated) {
          setExternalAuditList((prev) =>
            sortExternalAudits(prev.map((a) => (a.id === id ? { ...a, ...updated } : a)))
          );
        }
        return updated;
      });
    } catch (err) {
      console.error("closeCourseCoordinatorNC error:", err);
      throw err;
    }
  };

  const closeExternalAuditProcess = async (id, closureData = {}) => {
    try {
      return await executeSyncedMutation("externalAudit", "FINAL_CLOSED", async () => {
        const updated = await externalAuditService.closeExternalAudit(id, closureData, token);
        if (updated) {
          setExternalAuditList((prev) =>
            sortExternalAudits(prev.map((a) => (a.id === id ? { ...a, ...updated } : a)))
          );
        }
        return updated;
      });
    } catch (err) {
      console.error("closeExternalAuditProcess error:", err);
      throw err;
    }
  };

  // ==================== TASK & DOCUMENT ACTIONS ====================
  const addTask = async (taskData) => {
    try {
      return await executeSyncedMutation("task", "CREATED", async () => {
        const created = await taskService.createTask(taskData, token);
        setTasks((items) => [created, ...items]);
        return created;
      });
    } catch (err) {
      console.error("addTask failed:", err);
      throw err;
    }
  };

  const updateTaskStatus = async (id, status) => {
    try {
      return await executeSyncedMutation("task", "STATUS_UPDATED", async () => {
        const updated = await taskService.updateTaskStatus(id, status, token);
        setTasks((items) => items.map((t) => (t.id === id ? updated : t)));
        return updated;
      });
    } catch (err) {
      console.error("updateTaskStatus failed:", err);
      throw err;
    }
  };

  const updateTask = async (id, taskData) => {
    try {
      return await executeSyncedMutation("task", "UPDATED", async () => {
        const updated = await taskService.updateTask(id, taskData, token);
        setTasks((items) => items.map((t) => (t.id === id ? updated : t)));
        return updated;
      });
    } catch (err) {
      console.error("updateTask failed:", err);
      throw err;
    }
  };

  const deleteTask = async (id) => {
    try {
      await executeSyncedMutation("task", "DELETED", async () => {
        await taskService.deleteTask(id, token);
        setTasks((items) => items.filter((t) => t.id !== id));
      });
    } catch (err) {
      console.error("deleteTask failed:", err);
      throw err;
    }
  };

  const createDocument = async (docData) => {
    try {
      return await executeSyncedMutation("document", "CREATED", async () => {
        const created = await documentService.createDocument(docData, token);
        setDocuments((items) => [created, ...items]);
        return created;
      });
    } catch (err) {
      console.error("createDocument failed:", err);
      throw err;
    }
  };

  const uploadDocumentWithFile = async (formData) => {
    try {
      return await executeSyncedMutation("document", "UPLOADED", async () => {
        const created = await documentService.uploadDocumentWithFile(formData, token);
        setDocuments((items) => [created, ...items]);
        return created;
      });
    } catch (err) {
      console.error("uploadDocumentWithFile failed:", err);
      throw err;
    }
  };

  const addVersion = async (id, notes = "") => {
    try {
      return await executeSyncedMutation("document", "VERSION_CREATED", async () => {
        const updated = await documentService.createVersion(id, notes, token);
        setDocuments((items) => items.map((doc) => (doc.id === id ? updated : doc)));
        return updated;
      });
    } catch (err) {
      console.error("addVersion failed:", err);
      throw err;
    }
  };

  const updateDocumentStatus = async (id, status, comments = "") => {
    try {
      return await executeSyncedMutation("document", "STATUS_UPDATED", async () => {
        const updated = await documentService.updateDocumentStatus(id, status, comments, token);
        setDocuments((items) => items.map((doc) => (doc.id === id ? updated : doc)));
        return updated;
      });
    } catch (err) {
      console.error("updateDocumentStatus failed:", err);
      throw err;
    }
  };

  const downloadDocument = (id) => {
    return documentService.downloadDocument(id, token);
  };

  const fetchDocumentFile = (id, options = { inline: true }) => {
    return documentService.fetchDocumentFile(id, options, token);
  };

  const deleteDocument = async (id) => {
    try {
      await executeSyncedMutation("document", "DELETED", async () => {
        await documentService.deleteDocument(id, token);
        setDocuments((items) => items.filter((d) => d.id !== id));
      });
    } catch (err) {
      console.error("deleteDocument failed:", err);
      throw err;
    }
  };

  const updateDocument = async (id, docData) => {
    try {
      return await executeSyncedMutation("document", "UPDATED", async () => {
        const updated = await documentService.updateDocument(id, docData, token);
        setDocuments((items) => items.map((doc) => (doc.id === id ? updated : doc)));
        return updated;
      });
    } catch (err) {
      console.error("updateDocument failed:", err);
      throw err;
    }
  };

  const markNotificationRead = async (id) => {
    try {
      await notificationService.markRead(id, token);
      setNotifications((items) =>
        items.map((n) => (n.id === id ? { ...n, read: true } : n))
      );
      broadcastSyncInvalidation("notification", "READ");
    } catch (err) {
      if (isAuthExpiredError(err)) logout();
      console.error("markNotificationRead failed:", err);
      throw err;
    }
  };

  const markAllNotificationsRead = async () => {
    try {
      await notificationService.markAllRead(token);
      setNotifications((items) => items.map((n) => ({ ...n, read: true })));
      broadcastSyncInvalidation("notification", "READ_ALL");
    } catch (err) {
      if (isAuthExpiredError(err)) logout();
      console.error("markAllNotificationsRead failed:", err);
      throw err;
    }
  };

  // Compatibility wrapper: server-persisted notifications are synced from MongoDB
  const pushNotification = () => {
    scheduleSilentRefresh(100);
  };

  return (
    <AppContext.Provider
      value={{
        currentUser,
        token,
        documents,
        tasks,
        notifications,
        processes,
        employees,
        usersList,
        mrmList,
        auditList,
        scheduleAudit,
        shareAuditSchedule,
        confirmAuditSchedule,
        submitNoticingSheet,
        shareNCDocs,
        submitAuditeeClosure,
        finalCloseAudit,
        externalAuditList,
        logExternalAuditSchedule,
        shareExternalAuditSchedule,
        uploadExternalAuditNCDocs,
        downloadExternalAuditNCDoc,
        closeCourseCoordinatorNC,
        closeExternalAuditProcess,
        activities,
        headOverview,
        loading,
        loginUser,
        logout,
        addUser,
        updateUser,
        toggleUserStatus,
        deleteUser,
        addMRM,
        scheduleMRM,
        updateMRM,
        saveMoM,
        uploadMoMFile,
        submitMRMForApproval,
        requestMRMApproval,
        approveMRM,
        requestChangesMRM,
        rejectMRM,
        resubmitMRM,
        shareMRM,
        shareMeetingEmail,
        acknowledgeMRM,
        addTask,
        updateTask,
        updateTaskStatus,
        deleteTask,
        createDocument,
        uploadDocumentWithFile,
        deleteDocument,
        updateDocument,
        addVersion,
        updateDocumentStatus,
        downloadDocument,
        fetchDocumentFile,
        dashboardStats,
        waveDatasets,
        markNotificationRead,
        markAllNotificationsRead,
        pushNotification,
        refreshData,
        silentRefresh,
        isRealtimeConnected,
        lastSyncTime
      }}
    >
      {children}
    </AppContext.Provider>
  );
}
