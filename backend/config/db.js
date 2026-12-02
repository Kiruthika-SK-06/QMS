import mongoose from "mongoose";
import dotenv from "dotenv";

dotenv.config();

const getMongoUri = (customUri) => {
  return customUri || process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/qms_database";
};

/**
 * Scrub credentials from MongoDB URI before writing any logs.
 */
export const redactMongoUri = (uri = "") => {
  try {
    return String(uri).replace(/(mongodb(?:\+srv)?:\/\/)([^:@\s]+):([^@\s]+)@/gi, "$1***:***@");
  } catch {
    return "[redacted]";
  }
};

// Global cache preserved across Vercel serverless warm invocations
const globalCache = globalThis.__mongooseCache || (globalThis.__mongooseCache = {
  conn: null,
  promise: null,
  memoryServer: null,
  uri: null
});

// Ensure queries fail fast rather than hanging indefinitely when disconnected on Vercel
if (process.env.VERCEL) {
  mongoose.set("bufferCommands", false);
}

// Register connection lifecycle listeners once per process
if (!globalCache.listenersRegistered) {
  globalCache.listenersRegistered = true;

  mongoose.connection.on("connected", () => {
    globalCache.conn = mongoose.connection;
    console.log(`\n🍃 MongoDB Connection Established: ${mongoose.connection.host}/${mongoose.connection.name}`);
  });

  mongoose.connection.on("disconnected", () => {
    globalCache.conn = null;
    console.warn("⚠️  MongoDB Disconnected");
  });

  mongoose.connection.on("error", (err) => {
    globalCache.conn = null;
    console.error("❌ MongoDB Connection Error:", err.message);
  });
}

export const connectDB = async (customUri = null) => {
  // Fast path: reuse active connection immediately
  if (mongoose.connection.readyState === 1) {
    globalCache.conn = mongoose.connection;
    return true;
  }

  // Deduplicate concurrent connection attempts via cached promise
  if (globalCache.promise) {
    try {
      const ok = await globalCache.promise;
      if (ok && mongoose.connection.readyState === 1) {
        return true;
      }
    } catch {
      // Fall through to fresh attempt if cached attempt failed
    }
  }

  // If Mongoose itself is mid-handshake (readyState === 2), wait once
  if (mongoose.connection.readyState === 2) {
    const connected = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(mongoose.connection.readyState === 1), 5000);
      mongoose.connection.once("connected", () => {
        clearTimeout(timer);
        resolve(true);
      });
      mongoose.connection.once("error", () => {
        clearTimeout(timer);
        resolve(false);
      });
    });
    if (connected) {
      globalCache.conn = mongoose.connection;
      return true;
    }
  }

  const uri = getMongoUri(customUri);
  globalCache.uri = uri;

  globalCache.promise = (async () => {
    const isServerless = !!process.env.VERCEL;
    const maxAttempts = isServerless ? 2 : 3;
    const timeoutMs = isServerless ? 5000 : 6000;

    // Conservative pool tuning for MongoDB Atlas M0 + Vercel serverless
    const poolOptions = {
      maxPoolSize: isServerless ? 1 : 5,
      minPoolSize: 0,
      maxIdleTimeMS: isServerless ? 5000 : 10000,
      serverSelectionTimeoutMS: timeoutMs,
      connectTimeoutMS: timeoutMs,
      socketTimeoutMS: 30000,
      retryWrites: true,
      w: "majority"
    };

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        if (mongoose.connection.readyState === 1) {
          globalCache.conn = mongoose.connection;
          return true;
        }

        const conn = await mongoose.connect(uri, poolOptions);
        globalCache.conn = conn.connection;
        console.log(`\n🍃 MongoDB Connected: ${conn.connection.host}/${conn.connection.name}`);
        return true;
      } catch (error) {
        console.warn(
          `⚠️  MongoDB connection attempt ${attempt}/${maxAttempts} failed (${redactMongoUri(uri)}): ${error.message}`
        );
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 400));
        }
      }
    }

    // In Vercel serverless environment, embedded memory server cannot run
    if (isServerless) {
      console.warn("⚠️  Running on Vercel: MongoDB Atlas connection could not be established after retries.");
      globalCache.conn = null;
      return false;
    }

    // Local development fallback: embedded MongoMemoryServer
    try {
      console.log("🍃 Starting embedded MongoDB instance for local development...");
      const { MongoMemoryServer } = await import("mongodb-memory-server");
      if (!globalCache.memoryServer) {
        globalCache.memoryServer = await MongoMemoryServer.create();
      }
      const memUri = globalCache.memoryServer.getUri();
      globalCache.uri = memUri;
      const conn = await mongoose.connect(memUri, {
        maxPoolSize: 5,
        minPoolSize: 0,
        maxIdleTimeMS: 10000
      });
      globalCache.conn = conn.connection;
      console.log(`\n🍃 Embedded MongoDB Connected: ${conn.connection.host}/${conn.connection.name}`);
      return true;
    } catch (memErr) {
      globalCache.conn = null;
      console.error(`❌ Failed to start embedded MongoDB instance: ${memErr.message}`);
      return false;
    }
  })();

  try {
    return !!(await globalCache.promise);
  } finally {
    globalCache.promise = null;
  }
};

/**
 * Returns non-sensitive database health metadata.
 * Never exposes MongoDB connection URIs, hosts credentials, or secrets.
 */
export const getDBStatus = () => {
  const readyState = mongoose.connection.readyState;
  const active = globalCache.uri || process.env.MONGODB_URI || "";
  const provider = globalCache.memoryServer
    ? "Embedded Memory Server"
    : active.startsWith("mongodb+srv://")
      ? "MongoDB Atlas"
      : "MongoDB";

  return {
    connected: readyState === 1,
    state: ["disconnected", "connected", "connecting", "disconnecting"][readyState] || "unknown",
    provider,
    isEmbedded: !!globalCache.memoryServer
  };
};

/**
 * Ensures MongoDB is connected before serving a database-backed operation.
 * Returns true if connected; otherwise sends HTTP 503 and returns false.
 */
export const requireDbConnection = (res, message = "Database service unavailable. Please retry once connected.") => {
  if (mongoose.connection.readyState === 1) {
    return true;
  }
  if (res) {
    res.status(503).json({
      success: false,
      message
    });
  }
  return false;
};

export default { connectDB, getDBStatus, redactMongoUri, requireDbConnection };
