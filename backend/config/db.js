import mongoose from "mongoose";
import dotenv from "dotenv";

dotenv.config();

const getMongoUri = (customUri) => {
  return customUri || process.env.MONGODB_URI || "mongodb://127.0.0.1:27017/qms_database";
};

let isConnected = false;
let activeUri = getMongoUri();
let memoryServerInstance = null;
let connectingPromise = null;

// Ensure queries fail fast rather than hanging indefinitely when disconnected on Vercel
if (process.env.VERCEL) {
  mongoose.set("bufferCommands", false);
}

// Monitor connection events
mongoose.connection.on("connected", () => {
  isConnected = true;
  console.log(`\n🍃 MongoDB Connection Established: ${mongoose.connection.host}/${mongoose.connection.name}`);
});

mongoose.connection.on("disconnected", () => {
  isConnected = false;
  console.warn("⚠️  MongoDB Disconnected");
});

mongoose.connection.on("error", (err) => {
  isConnected = false;
  console.error("❌ MongoDB Connection Error:", err.message);
});

export const connectDB = async (customUri = null) => {
  const uri = getMongoUri(customUri);

  // If already connected, return immediately
  if (mongoose.connection.readyState === 1) {
    isConnected = true;
    return true;
  }

  // If an existing connection attempt is in progress, await it
  if (connectingPromise) {
    try {
      const res = await connectingPromise;
      if (res && mongoose.connection.readyState === 1) {
        isConnected = true;
        return true;
      }
    } catch { }
  }

  // If Mongoose is already connecting (readyState === 2), wait for completion
  if (mongoose.connection.readyState === 2) {
    const connected = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(mongoose.connection.readyState === 1), 6000);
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
      isConnected = true;
      return true;
    }
  }

  connectingPromise = (async () => {
    const isVercel = !!process.env.VERCEL;
    const maxAttempts = isVercel ? 2 : 3;
    const timeoutMs = isVercel ? 4500 : 8000;

    // 1. Attempt connection with retry (handles cloud serverless cold start / TLS alerts)
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        if (mongoose.connection.readyState === 1) return true;

        const conn = await mongoose.connect(uri, {
          serverSelectionTimeoutMS: timeoutMs,
          connectTimeoutMS: timeoutMs,
          socketTimeoutMS: 45000,
          maxPoolSize: 10,
          minPoolSize: 1,
          retryWrites: true,
          w: "majority"
        });

        isConnected = true;
        activeUri = uri;
        console.log(`\n🍃 MongoDB Connected: ${conn.connection.host}/${conn.connection.name}`);
        return true;
      } catch (error) {
        console.warn(`⚠️  MongoDB connection attempt ${attempt}/${maxAttempts} failed: ${error.message}`);
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 400));
        }
      }
    }

    // In Vercel serverless environment, embedded memory server cannot run
    if (process.env.VERCEL) {
      console.warn("⚠️  Running on Vercel: MongoDB Atlas cloud connection could not be established after retries.");
      isConnected = false;
      return false;
    }

    // 2. Fallback: Automatically start an embedded MongoDB server instance (Local dev only)
    try {
      console.log("🍃 Starting embedded MongoDB instance for seamless local operation...");
      const { MongoMemoryServer } = await import("mongodb-memory-server");
      if (!memoryServerInstance) {
        memoryServerInstance = await MongoMemoryServer.create();
      }
      activeUri = memoryServerInstance.getUri();
      const conn = await mongoose.connect(activeUri);
      isConnected = true;
      console.log(`\n🍃 Embedded MongoDB Connected: ${conn.connection.host}/${conn.connection.name}`);
      console.log(`🍃 Database instance running at: ${activeUri}`);
      return true;
    } catch (memErr) {
      isConnected = false;
      console.error(`❌ Failed to start embedded MongoDB instance: ${memErr.message}`);
      return false;
    }
  })();

  try {
    const res = await connectingPromise;
    connectingPromise = null;
    return !!res;
  } catch {
    connectingPromise = null;
    return false;
  }
};

export const getDBStatus = () => ({
  connected: mongoose.connection.readyState === 1,
  uri: activeUri,
  state: ["disconnected", "connected", "connecting", "disconnecting"][mongoose.connection.readyState] || "unknown",
  isEmbedded: !!memoryServerInstance
});

export default { connectDB, getDBStatus };
