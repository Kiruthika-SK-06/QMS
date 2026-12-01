/**
 * Read-Only Production Account Compatibility & Bcrypt Hash Verifier
 *
 * Inspects User documents in MongoDB WITHOUT printing passwords or bcrypt hashes
 * and WITHOUT modifying any database records.
 *
 * Usage:
 *   node backend/scripts/verifyProductionAccounts.js
 *   node backend/scripts/verifyProductionAccounts.js --json
 */

import mongoose from "mongoose";
import dotenv from "dotenv";
import path from "path";
import { fileURLToPath } from "url";
import { User } from "../models/User.js";
import { connectDB, redactMongoUri } from "../config/db.js";
import { normalizeRole } from "../middleware/authMiddleware.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.join(__dirname, "../.env") });

const BCRYPT_HASH_REGEX = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;
const EXPECTED_CANONICAL_ROLES = new Set(["owner", "qm", "Head", "auditor"]);

/**
 * Evaluates a lean list of User records in memory and returns sanitized
 * readiness flags. Never includes password strings or hash values in output.
 */
export function evaluateAccountCompatibility(users = []) {
  const now = Date.now();
  const accounts = users.map((u) => {
    const rawPassword = typeof u.password === "string" ? u.password : "";
    const hasPasswordField = rawPassword.length > 0;
    const hasValidBcryptHash = BCRYPT_HASH_REGEX.test(rawPassword);
    const canonicalRole = normalizeRole(u.role);
    const isRoleSupported = EXPECTED_CANONICAL_ROLES.has(canonicalRole);
    const isLocked = Boolean(u.lockUntil && new Date(u.lockUntil).getTime() > now);
    const isActive = u.status === "Active";
    const canAuthenticate = hasValidBcryptHash && isActive && isRoleSupported && !isLocked;

    return {
      id: u.id,
      username: u.username,
      email: u.email,
      role: u.role,
      canonicalRole,
      roleTitle: u.roleTitle,
      status: u.status,
      emailVerified: Boolean(u.emailVerified),
      hasPasswordField,
      hasValidBcryptHash,
      isRoleSupported,
      loginAttempts: Number(u.loginAttempts || 0),
      isLocked,
      canAuthenticate
    };
  });

  const summary = {
    totalUsers: accounts.length,
    activeUsers: accounts.filter((a) => a.status === "Active").length,
    validBcryptHashes: accounts.filter((a) => a.hasValidBcryptHash).length,
    invalidOrMissingHashes: accounts.filter((a) => !a.hasValidBcryptHash).length,
    activeMissingValidHash: accounts.filter((a) => a.status === "Active" && !a.hasValidBcryptHash).length,
    unsupportedRoles: accounts.filter((a) => !a.isRoleSupported).length,
    lockedAccounts: accounts.filter((a) => a.isLocked).length,
    readyToAuthenticate: accounts.filter((a) => a.canAuthenticate).length
  };

  return { summary, accounts };
}

/**
 * Connects in read-only mode to MongoDB and audits user credential readiness.
 * Does not perform any writes and never outputs secret hashes.
 */
export async function verifyProductionAccounts({ uri = null, disconnectAfter = false } = {}) {
  const targetUri = uri || process.env.MONGODB_URI;
  if (!targetUri) {
    throw new Error("MONGODB_URI is required to verify production accounts.");
  }

  await connectDB(targetUri);

  const users = await User.find({})
    .select("id username email role roleTitle status emailVerified password loginAttempts lockUntil")
    .sort({ role: 1, username: 1 })
    .lean();

  const report = evaluateAccountCompatibility(users);

  if (disconnectAfter) {
    await mongoose.disconnect();
  }

  return report;
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectExecution) {
  const jsonFlag = process.argv.includes("--json");
  const targetUri = process.env.MONGODB_URI;

  if (!targetUri) {
    console.error("Error: MONGODB_URI environment variable is not set.");
    process.exit(1);
  }

  console.log(`Connecting read-only to ${redactMongoUri(targetUri)} ...`);

  verifyProductionAccounts({ uri: targetUri, disconnectAfter: true })
    .then((report) => {
      if (jsonFlag) {
        console.log(JSON.stringify(report, null, 2));
      } else {
        console.log("\n=== Production Account Compatibility Summary (Read-Only) ===");
        console.table([report.summary]);
        console.log("\n=== Per-Account Compatibility (No Passwords/Hashes Exposed) ===");
        console.table(
          report.accounts.map((a) => ({
            username: a.username,
            role: `${a.role} -> ${a.canonicalRole}`,
            status: a.status,
            validBcrypt: a.hasValidBcryptHash,
            locked: a.isLocked,
            canLogin: a.canAuthenticate
          }))
        );
      }

      if (report.summary.activeMissingValidHash > 0 || report.summary.unsupportedRoles > 0) {
        console.warn(
          "\nWarning: One or more active accounts lack a valid bcrypt hash or have an unsupported role."
        );
        process.exitCode = 2;
      }
    })
    .catch(async (err) => {
      console.error("Account verification failed:", err.message);
      try {
        await mongoose.disconnect();
      } catch {}
      process.exit(1);
    });
}
