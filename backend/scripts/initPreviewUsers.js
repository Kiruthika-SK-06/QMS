/**
 * Safe Isolated Preview User Initialization Script (qms_preview ONLY)
 *
 * Initializes the four QMS test role accounts in the isolated `qms_preview`
 * MongoDB Atlas database without overwriting existing records and without
 * touching `qms_admin` or any other database.
 *
 * Safety Guarantees:
 * - Does NOT load `.env` automatically and does NOT import `seed.js` or `db.js`.
 * - Validates BEFORE connecting AND AFTER connecting that the database name
 *   is strictly `qms_preview` (aborts immediately otherwise).
 * - Checks duplicate usernames, emails, and employee IDs; never overwrites.
 * - Reads passwords at execution time (masked prompt or runtime env vars);
 *   never hardcodes passwords and never logs plaintext passwords or hashes.
 * - Uses existing `User` model, `ROLE_METADATA` values, `bcryptjs`, and atomic
 *   ID generation (`generateUserId` / `generateEventId`).
 *
 * Usage:
 *   $env:PREVIEW_MONGODB_URI = "mongodb+srv://<USER>:<PASS>@<CLUSTER>/qms_preview?retryWrites=true&w=majority"
 *   node backend/scripts/initPreviewUsers.js
 */

import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import { User } from "../models/User.js";
import { AuthAudit } from "../models/AuthAudit.js";
import { normalizeRole } from "../middleware/authMiddleware.js";
import { generateUserId, generateEventId } from "../utils/idGenerator.js";

const REQUIRED_DB_NAME = "qms_preview";
const MIN_PASSWORD_LENGTH = 6;

// Exact role metadata aligned with backend/controllers/userController.js ROLE_METADATA
const ROLE_METADATA = {
  owner: {
    roleTitle: "Course Coordinator",
    designation: "Course Coordinator",
    department: "Academic Division",
    process: "Course Management",
    privileges: ["Manage Documents", "Draft Minutes of Meeting (MoM)", "Assign & Supervise Tasks"]
  },
  qm: {
    roleTitle: "QMS Coordinator",
    designation: "QMS Coordinator",
    department: "Quality Assurance & Compliance",
    process: "Quality Management & MRM",
    privileges: [
      "Manage Documents",
      "Review Documents",
      "Plan & Schedule MRM",
      "Share MRM with Coordinators",
      "User Management",
      "Assign & Supervise Tasks",
      "View Audit Logs & Reports"
    ]
  },
  Head: {
    roleTitle: "Trust Head",
    designation: "Trust Head",
    department: "Trust Governance",
    process: "Governance & Approvals",
    privileges: ["Approve MRM", "Review Documents", "View Audit Logs & Reports"]
  },
  auditor: {
    roleTitle: "Internal Auditor",
    designation: "Internal Auditor",
    department: "Internal Quality Audit Division",
    process: "Quality & Compliance Audit",
    privileges: ["Review Documents", "Approve MRM", "View Audit Logs & Reports"]
  }
};

const PREVIEW_ACCOUNTS = [
  {
    key: "QM",
    envVar: "PREVIEW_QM_PASSWORD",
    name: "QMS Preview Coordinator",
    username: "qmpreview",
    email: "qmpreview@cdac.in",
    employeeId: "PRV-QM-01",
    role: "qm"
  },
  {
    key: "OWNER",
    envVar: "PREVIEW_OWNER_PASSWORD",
    name: "Course Preview Coordinator",
    username: "coordinatorpreview",
    email: "coordinatorpreview@cdac.in",
    employeeId: "PRV-CC-01",
    role: "owner"
  },
  {
    key: "HEAD",
    envVar: "PREVIEW_HEAD_PASSWORD",
    name: "Trust Preview Head",
    username: "headpreview",
    email: "headpreview@cdac.in",
    employeeId: "PRV-TH-01",
    role: "Head"
  },
  {
    key: "AUDITOR",
    envVar: "PREVIEW_AUDITOR_PASSWORD",
    name: "Internal Preview Auditor",
    username: "auditorpreview",
    email: "auditorpreview@cdac.in",
    employeeId: "PRV-IA-01",
    role: "auditor"
  }
];

function redactMongoUri(uri = "") {
  return String(uri).replace(/(mongodb(?:\+srv)?:\/\/)([^:@\s]+):([^@\s]+)@/gi, "$1***:***@");
}

function extractDatabaseNameFromUri(rawUri) {
  if (!rawUri || typeof rawUri !== "string") {
    return "";
  }
  const trimmed = rawUri.trim();
  if (!/^mongodb(?:\+srv)?:\/\//i.test(trimmed)) {
    return "";
  }
  try {
    const parsed = new URL(trimmed);
    const dbName = parsed.pathname.replace(/^\/+|\/+$/g, "");
    return dbName;
  } catch {
    return "";
  }
}

function getPreviewUriFromExecutionContext() {
  const uriArg = process.argv.slice(2).find((arg) => arg.startsWith("--uri="));
  if (uriArg) {
    return uriArg.slice("--uri=".length).trim();
  }
  return (process.env.PREVIEW_MONGODB_URI || process.env.MONGODB_URI || "").trim();
}

function promptHidden(question) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY || typeof process.stdin.setRawMode !== "function") {
      reject(
        new Error(
          "Interactive TTY unavailable. Set runtime env vars (PREVIEW_QM_PASSWORD, PREVIEW_OWNER_PASSWORD, PREVIEW_HEAD_PASSWORD, PREVIEW_AUDITOR_PASSWORD) before executing."
        )
      );
      return;
    }

    const stdin = process.stdin;
    const prevRawMode = Boolean(stdin.isRaw);
    const chars = [];

    const cleanup = () => {
      stdin.removeListener("data", onData);
      try {
        stdin.setRawMode(prevRawMode);
      } catch {}
      stdin.pause();
    };

    const onData = (chunk) => {
      const str = chunk.toString("utf8");

      // Ignore multi-byte ANSI escape sequences (arrow keys, Home/End, Delete, etc.)
      if (str.startsWith("\x1b")) {
        return;
      }

      for (let i = 0; i < str.length; i += 1) {
        const ch = str[i];
        const code = ch.charCodeAt(0);

        if (ch === "\r" || ch === "\n") {
          process.stdout.write("\n");
          cleanup();
          resolve(chars.join("").trim());
          return;
        }

        if (code === 3) {
          // Ctrl+C
          process.stdout.write("\n");
          cleanup();
          reject(new Error("Password entry cancelled by user."));
          return;
        }

        if (code === 8 || code === 127) {
          // Backspace / Delete
          if (chars.length > 0) {
            chars.pop();
            process.stdout.write("\b \b");
          }
          continue;
        }

        // Ignore other non-printable ASCII control characters
        if (code < 32) {
          continue;
        }

        chars.push(ch);
        process.stdout.write("*");
      }
    };

    process.stdout.write(question);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
  });
}

async function resolveAccountPassword(account) {
  const envPass = (process.env[account.envVar] || "").trim();
  if (envPass) {
    if (envPass.length < MIN_PASSWORD_LENGTH) {
      throw new Error(
        `Environment variable ${account.envVar} must be at least ${MIN_PASSWORD_LENGTH} characters long.`
      );
    }
    return envPass;
  }

  const entered = await promptHidden(
    `Enter password for ${account.name} (${account.username} / role=${account.role}, min ${MIN_PASSWORD_LENGTH} chars): `
  );
  if (entered.length < MIN_PASSWORD_LENGTH) {
    throw new Error(
      `Password for ${account.username} must be at least ${MIN_PASSWORD_LENGTH} characters long.`
    );
  }
  return entered;
}

async function main() {
  console.log("\n=============================================================");
  console.log("QMS Preview Isolated Account Initializer (Target: qms_preview)");
  console.log("=============================================================\n");

  const targetUri = getPreviewUriFromExecutionContext();
  if (!targetUri) {
    console.error("ABORTED: Set PREVIEW_MONGODB_URI (or pass --uri=...) targeting qms_preview.");
    process.exit(1);
  }

  // Strict pre-connect guard: refuse non-qms_preview or qms_admin URIs before any socket is opened
  const preConnectDbName = extractDatabaseNameFromUri(targetUri);
  if (preConnectDbName !== REQUIRED_DB_NAME) {
    console.error(
      `ABORTED BEFORE CONNECT: URI database name must be strictly '${REQUIRED_DB_NAME}', got '${preConnectDbName || "(empty)"}'.`
    );
    process.exit(1);
  }
  if (/qms_admin/i.test(targetUri)) {
    console.error("ABORTED BEFORE CONNECT: Refusing URI referencing 'qms_admin'.");
    process.exit(1);
  }

  console.log(`Target URI (redacted): ${redactMongoUri(targetUri)}`);
  console.log(`Pre-connect DB check passed: '${preConnectDbName}'\n`);

  await mongoose.connect(targetUri, {
    serverSelectionTimeoutMS: 8000,
    maxPoolSize: 1,
    minPoolSize: 0
  });

  try {
    // Strict post-connect guard: verify active MongoDB database name
    const actualConnName = mongoose.connection.name;
    const actualDbName = mongoose.connection.db?.databaseName;
    if (actualConnName !== REQUIRED_DB_NAME || actualDbName !== REQUIRED_DB_NAME) {
      throw new Error(
        `ABORTED AFTER CONNECT: Connected database mismatch (name='${actualConnName}', db='${actualDbName}'). Expected strictly '${REQUIRED_DB_NAME}'.`
      );
    }

    console.log(`Connected cleanly to isolated database '${actualDbName}'.\n`);

    const results = [];
    const accountsToCreate = [];

    // Pass 1: Identify missing vs existing accounts without mutating database
    for (const acct of PREVIEW_ACCOUNTS) {
      const canonicalRole = normalizeRole(acct.role);
      const meta = ROLE_METADATA[canonicalRole];
      if (!meta) {
        throw new Error(`Unsupported role metadata for '${acct.role}'.`);
      }

      const cleanUsername = acct.username.trim().toLowerCase();
      const cleanEmail = acct.email.trim().toLowerCase();
      const cleanEmpId = acct.employeeId.trim().toUpperCase();

      // Check duplicates by username, email, OR employeeId — never overwrite existing users
      const existing = await User.findOne({
        $or: [
          { username: cleanUsername },
          { email: cleanEmail },
          { employeeId: cleanEmpId }
        ]
      })
        .select("id username email employeeId role status")
        .lean();

      if (existing) {
        const conflictReasons = [];
        if (existing.username === cleanUsername) conflictReasons.push(`username='${cleanUsername}'`);
        if (existing.email === cleanEmail) conflictReasons.push(`email='${cleanEmail}'`);
        if (existing.employeeId === cleanEmpId) conflictReasons.push(`employeeId='${cleanEmpId}'`);

        results.push({
          action: "SKIPPED_EXISTING",
          role: `${meta.roleTitle} (${canonicalRole})`,
          id: existing.id,
          username: existing.username,
          email: existing.email,
          employeeId: existing.employeeId,
          reason: `Matched existing user (${conflictReasons.join(", ")})`
        });
        continue;
      }

      accountsToCreate.push({
        acct,
        canonicalRole,
        meta,
        cleanUsername,
        cleanEmail,
        cleanEmpId
      });
    }

    // Pass 2: Collect and validate all required passwords BEFORE creating any account
    for (const item of accountsToCreate) {
      item.plainPassword = await resolveAccountPassword(item.acct);
    }

    // Pass 3: Hash passwords, allocate atomic IDs, and create verified Active accounts
    for (const item of accountsToCreate) {
      const { acct, canonicalRole, meta, cleanUsername, cleanEmail, cleanEmpId, plainPassword } = item;
      const hashedPassword = await bcrypt.hash(plainPassword, 10);
      const userId = await generateUserId();
      const initials = acct.name
        .trim()
        .split(/\s+/)
        .map((w) => w[0])
        .join("")
        .slice(0, 2)
        .toUpperCase();

      const created = await User.create({
        id: userId,
        username: cleanUsername,
        email: cleanEmail,
        employeeId: cleanEmpId,
        password: hashedPassword,
        name: acct.name.trim(),
        role: canonicalRole,
        roleTitle: meta.roleTitle,
        initials,
        department: meta.department,
        process: meta.process,
        designation: meta.designation,
        status: "Active",
        emailVerified: true,
        invitedBy: "Preview Initialization Script",
        invitedAt: new Date(),
        activatedAt: new Date(),
        loginAttempts: 0,
        lockUntil: null,
        privileges: meta.privileges,
        joinDate: new Date().toLocaleDateString("en-GB", {
          day: "2-digit",
          month: "short",
          year: "numeric"
        })
      });

      let auditWarning = "";
      try {
        await AuthAudit.create({
          id: generateEventId("AUDIT-PREVIEW-INIT"),
          action: "ACCOUNT_ACTIVATED",
          actor: "Preview Initialization Script",
          targetEmail: created.email,
          targetRole: created.role,
          details: `Initialized isolated preview test account '${created.username}' (${created.roleTitle}, ${created.employeeId})`,
          status: "SUCCESS"
        });
      } catch (auditErr) {
        auditWarning = auditErr.message;
        console.warn(
          `Warning: User '${created.username}' (${created.id}) was created, but AuthAudit logging failed: ${auditErr.message}`
        );
      }

      results.push({
        action: "CREATED",
        role: `${created.roleTitle} (${created.role})`,
        id: created.id,
        username: created.username,
        email: created.email,
        employeeId: created.employeeId,
        status: `${created.status} / verified=${created.emailVerified}${auditWarning ? " (audit warning)" : ""}`
      });
    }

    console.log("\n=== Initialization Results (qms_preview) ===");
    console.table(results);
    console.log("Done. No existing users were overwritten and no plaintext credentials were logged.\n");
  } finally {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.disconnect().catch(() => {});
    }
  }
}

main().catch(async (err) => {
  console.error("\nPreview user initialization aborted:", err.message);
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect().catch(() => {});
  }
  process.exit(1);
});
