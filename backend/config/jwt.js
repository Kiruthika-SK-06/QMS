import crypto from "crypto";

let ephemeralDevSecret = null;

/**
 * Retrieve JWT signing/verification secret safely.
 * Never falls back to a hardcoded static string.
 * In production/Vercel, fails safely if JWT_SECRET is not configured.
 */
export function getJwtSecret() {
  const secret = process.env.JWT_SECRET && process.env.JWT_SECRET.trim();
  if (secret) {
    return secret;
  }

  const isProduction = !!process.env.VERCEL || process.env.NODE_ENV === "production";
  if (isProduction) {
    throw new Error("Server configuration error: JWT_SECRET environment variable is required in production.");
  }

  if (!ephemeralDevSecret) {
    ephemeralDevSecret = crypto.randomBytes(32).toString("hex");
    console.warn("⚠️  JWT_SECRET is not set; using ephemeral per-process secret for local non-production development.");
  }
  return ephemeralDevSecret;
}

export const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || "7d";
