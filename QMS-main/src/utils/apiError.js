const SYNC_CHANNEL_NAME = "qms_sync_channel";

/**
 * Structured HTTP/API error preserving status code and backend payload.
 */
export class ApiError extends Error {
  constructor(message, { status = 0, code = null, data = null } = {}) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

export async function parseErrorResponse(res, fallbackMessage = "Request failed") {
  let data = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  return new ApiError(data?.message || fallbackMessage, {
    status: res.status,
    code: data?.code || null,
    data
  });
}

export function isAuthExpiredError(err) {
  return Boolean(err && (err.status === 401 || err.code === "ACCOUNT_SUSPENDED"));
}

export function isConflictError(err) {
  return Boolean(err && err.status === 409);
}

/**
 * Broadcasts a lightweight cross-tab invalidation signal (never partial records)
 * so other tabs refresh authoritative state directly from MongoDB.
 */
export function broadcastSyncInvalidation(entity = "all", action = "UPDATED", originId = null) {
  try {
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
      channel.postMessage({
        type: "QMS_INVALIDATE",
        entity,
        action,
        originId,
        timestamp: Date.now()
      });
      channel.close();
    }
  } catch {
    // BroadcastChannel may be unavailable in restricted contexts
  }
}

export function subscribeSyncInvalidation(onInvalidate) {
  if (typeof BroadcastChannel === "undefined") {
    return () => {};
  }
  let channel = null;
  try {
    channel = new BroadcastChannel(SYNC_CHANNEL_NAME);
    channel.onmessage = (event) => {
      if (event?.data?.type === "QMS_INVALIDATE") {
        onInvalidate(event.data);
      }
    };
  } catch {
    return () => {};
  }
  return () => {
    try {
      if (channel) channel.close();
    } catch {}
  };
}
