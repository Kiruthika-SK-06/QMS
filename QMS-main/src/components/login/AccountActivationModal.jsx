import React, { useState, useEffect } from "react";
import {
  Mail,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Lock,
  Eye,
  EyeOff,
  KeyRound,
  RotateCw
} from "lucide-react";
import Modal from "../tasks/Modal";
import { authService } from "../../services/authService";

const OTP_VALIDITY_SECONDS = 300; // 5 minutes (05:00)
const RESEND_COOLDOWN_SECONDS = 60;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const formatTimer = (totalSeconds) => {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = String(Math.floor(safe / 60)).padStart(2, "0");
  const secs = String(safe % 60).padStart(2, "0");
  return `${mins}:${secs}`;
};

export default function AccountActivationModal({ initialEmail = "", onClose, onSuccess }) {
  // Modes: "request" (enter email & Send OTP) | "verify" (enter 6-digit OTP) | "createPassword" | "done"
  const [mode, setMode] = useState("request");
  const [email, setEmail] = useState(initialEmail);

  // OTP and password state
  const [code, setCode] = useState("");
  const [activationToken, setActivationToken] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Status & countdown timers (started only after OTP is sent)
  const [loading, setLoading] = useState(false);
  const [resendLoading, setResendLoading] = useState(false);
  const [otpExpiresAt, setOtpExpiresAt] = useState(null);
  const [resendAllowedAt, setResendAllowedAt] = useState(null);
  const [otpCountdown, setOtpCountdown] = useState(0);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [error, setError] = useState("");
  const [infoMessage, setInfoMessage] = useState("");

  useEffect(() => {
    if (mode !== "verify" || !otpExpiresAt) return undefined;

    const syncTimers = () => {
      const now = Date.now();
      setOtpCountdown(Math.max(0, Math.ceil((otpExpiresAt - now) / 1000)));
      if (resendAllowedAt) {
        setResendCooldown(Math.max(0, Math.ceil((resendAllowedAt - now) / 1000)));
      }
    };

    syncTimers();
    const timer = setInterval(syncTimers, 500);
    return () => clearInterval(timer);
  }, [mode, otpExpiresAt, resendAllowedAt]);

  const startOtpTimers = () => {
    const now = Date.now();
    setOtpExpiresAt(now + OTP_VALIDITY_SECONDS * 1000);
    setResendAllowedAt(now + RESEND_COOLDOWN_SECONDS * 1000);
    setOtpCountdown(OTP_VALIDITY_SECONDS);
    setResendCooldown(RESEND_COOLDOWN_SECONDS);
  };

  // Step 1: Send Activation OTP to Registered Email via Backend
  const handleSendOtp = async (e) => {
    if (e) e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();

    if (!cleanEmail || !EMAIL_PATTERN.test(cleanEmail)) {
      setError("Please enter a valid registered email address.");
      return;
    }

    setError("");
    setInfoMessage("");
    setLoading(true);

    try {
      const res = await authService.resendActivationOtp(cleanEmail);
      setEmail(cleanEmail);
      setCode("");
      startOtpTimers();
      setInfoMessage(res.message || "A 6-digit activation OTP has been sent to your registered email.");
      setMode("verify");
    } catch (err) {
      setError(err.message || "Failed to dispatch activation OTP. Please verify your registered email.");
    } finally {
      setLoading(false);
    }
  };

  // Step 2: Verify Activation OTP
  const handleVerifyOtp = async (e) => {
    if (e) e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    const cleanCode = code.trim();

    if (!cleanEmail || !EMAIL_PATTERN.test(cleanEmail)) {
      setError("Please enter a valid registered email address.");
      return;
    }

    if (otpCountdown <= 0) {
      setError("This OTP has expired (05:00 limit reached). Please resend a new OTP.");
      return;
    }

    if (!cleanCode || cleanCode.length !== 6 || !/^\d{6}$/.test(cleanCode)) {
      setError("Please enter the 6-digit numeric OTP sent to your email.");
      return;
    }

    setError("");
    setLoading(true);

    try {
      const res = await authService.verifyActivationOtp({ email: cleanEmail, code: cleanCode });
      if (!res?.activationToken) {
        throw new Error("Activation token was not issued. Please request a new OTP.");
      }
      setActivationToken(res.activationToken);
      setInfoMessage(res.message || "Activation OTP verified! Please create your password.");
      setMode("createPassword");
    } catch (err) {
      setError(err.message || "Invalid or expired OTP. Please verify and try again.");
    } finally {
      setLoading(false);
    }
  };

  // Step 2b: Resend Activation OTP after cooldown / expiry
  const handleResend = async () => {
    if (resendCooldown > 0 || resendLoading) return;
    const cleanEmail = email.trim().toLowerCase();

    if (!cleanEmail || !EMAIL_PATTERN.test(cleanEmail)) {
      setError("Please enter a valid registered email address.");
      return;
    }

    setResendLoading(true);
    setError("");

    try {
      const res = await authService.resendActivationOtp(cleanEmail);
      setCode("");
      startOtpTimers();
      setInfoMessage(res.message || "A new 6-digit OTP has been sent to your registered email.");
    } catch (err) {
      setError(err.message || "Failed to resend OTP. Please wait and try again.");
    } finally {
      setResendLoading(false);
    }
  };

  // Step 3: Create and Confirm Password
  const handleCreatePassword = async (e) => {
    e.preventDefault();
    const cleanPass = password.trim();
    const cleanConfirm = confirmPassword.trim();

    if (!cleanPass) {
      setError("Please enter your new password.");
      return;
    }

    if (cleanPass.length < 6) {
      setError("Password must be at least 6 characters in length.");
      return;
    }

    if (cleanPass !== cleanConfirm) {
      setError("Passwords do not match. Please verify.");
      return;
    }

    setError("");
    setLoading(true);

    try {
      const res = await authService.activateAccount({
        email: email.trim().toLowerCase(),
        activationToken,
        password: cleanPass,
        confirmPassword: cleanConfirm
      });

      setInfoMessage(res.message || "Account activated successfully!");
      setMode("done");
      if (onSuccess) onSuccess(email.trim().toLowerCase());
    } catch (err) {
      setError(err.message || "Failed to activate account. Please verify your token and try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      title="C-DAC QMS - Account Activation"
      isOpen={true}
      onClose={onClose}
      maxWidth="480px"
    >
      <div style={{ padding: "8px 4px" }}>
        {mode === "createPassword" && (
          <div style={{ marginBottom: "18px" }}>
            <h3 style={{ margin: 0, fontSize: "16px", fontWeight: "700", color: "#050B3B" }}>
              Create Account Password
            </h3>
            <p style={{ margin: "2px 0 0 0", fontSize: "12px", color: "#64748b" }}>
              Configure your secure personal password
            </p>
          </div>
        )}

        {/* Global Error Banner */}
        {error && (
          <div
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: "8px",
              padding: "10px 14px",
              background: "#fef2f2",
              border: "1px solid #fecaca",
              borderRadius: "6px",
              color: "#991b1b",
              fontSize: "13px",
              marginBottom: "16px",
              lineHeight: "1.4"
            }}
          >
            <AlertCircle size={16} style={{ flexShrink: 0, marginTop: "2px" }} />
            <span>{error}</span>
          </div>
        )}

        {/* Global Info / Success Banner */}
        {infoMessage && mode !== "done" && (
          <div
            style={{
              display: "flex",
              alignItems: "flex-start",
              gap: "8px",
              padding: "10px 14px",
              background: "#f0fdf4",
              border: "1px solid #bbf7d0",
              borderRadius: "6px",
              color: "#166534",
              fontSize: "13px",
              marginBottom: "16px",
              lineHeight: "1.4"
            }}
          >
            <CheckCircle2 size={16} style={{ flexShrink: 0, marginTop: "2px" }} />
            <span>{infoMessage}</span>
          </div>
        )}

        {/* MODE 0: REQUEST ACTIVATION OTP */}
        {mode === "request" && (
          <form onSubmit={handleSendOtp} style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
            <div>
              <label style={{ display: "block", fontSize: "13px", fontWeight: "600", color: "#1e293b", marginBottom: "6px" }}>
                Registered Email
              </label>
              <div style={{ position: "relative" }}>
                <Mail
                  size={16}
                  style={{ position: "absolute", left: "12px", top: "50%", transform: "translateY(-50%)", color: "#64748b" }}
                />
                <input
                  type="email"
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (error) setError("");
                  }}
                  placeholder="your.email@cdac.in"
                  required
                  style={{
                    width: "100%",
                    padding: "10px 12px 10px 38px",
                    border: "1px solid #cbd5e1",
                    borderRadius: "6px",
                    fontSize: "14px",
                    boxSizing: "border-box"
                  }}
                />
              </div>
            </div>

            <div style={{ display: "flex", gap: "10px", marginTop: "6px" }}>
              <button
                type="button"
                onClick={onClose}
                disabled={loading}
                style={{
                  flex: 1,
                  padding: "10px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  color: "#475569",
                  fontWeight: "600",
                  cursor: "pointer"
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loading || !email.trim()}
                style={{
                  flex: 2,
                  padding: "10px",
                  borderRadius: "6px",
                  border: "none",
                  background: "#050B3B",
                  color: "#ffffff",
                  fontWeight: "600",
                  cursor: loading || !email.trim() ? "not-allowed" : "pointer",
                  opacity: loading || !email.trim() ? 0.7 : 1,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "6px"
                }}
              >
                {loading && <Loader2 size={16} className="spin" />}
                <span>{loading ? "Sending OTP..." : "Send OTP"}</span>
              </button>
            </div>
          </form>
        )}

        {/* MODE 1: VERIFY ACTIVATION OTP */}
        {mode === "verify" && (
          <form onSubmit={handleVerifyOtp} style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
            <div
              style={{
                background: "#f8fafc",
                padding: "10px 14px",
                borderRadius: "6px",
                border: "1px solid #e2e8f0",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "12px"
              }}
            >
              <div>
                <span style={{ fontSize: "12px", color: "#64748b", display: "block" }}>Registered Email:</span>
                <strong style={{ fontSize: "14px", color: "#050B3B" }}>{email}</strong>
              </div>
              <button
                type="button"
                onClick={() => {
                  setMode("request");
                  setCode("");
                  setOtpExpiresAt(null);
                  setResendAllowedAt(null);
                  setOtpCountdown(0);
                  setResendCooldown(0);
                  setError("");
                  setInfoMessage("");
                }}
                style={{
                  background: "none",
                  border: "none",
                  color: "#384FB8",
                  fontSize: "12px",
                  fontWeight: "600",
                  cursor: "pointer",
                  padding: 0
                }}
              >
                Change
              </button>
            </div>

            <div>
              <label style={{ display: "block", fontSize: "13px", fontWeight: "600", color: "#1e293b", marginBottom: "6px" }}>
                Enter 6-Digit OTP
              </label>
              <div style={{ position: "relative" }}>
                <KeyRound
                  size={16}
                  style={{ position: "absolute", left: "12px", top: "50%", transform: "translateY(-50%)", color: "#64748b" }}
                />
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={code}
                  onChange={(e) => {
                    setCode(e.target.value.replace(/\D/g, ""));
                    if (error) setError("");
                  }}
                  placeholder="• • • • • •"
                  required
                  style={{
                    width: "100%",
                    padding: "10px 12px 10px 38px",
                    border: "1px solid #cbd5e1",
                    borderRadius: "6px",
                    fontSize: "18px",
                    letterSpacing: "4px",
                    fontWeight: "700",
                    boxSizing: "border-box"
                  }}
                />
              </div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: "8px", gap: "8px", flexWrap: "wrap" }}>
                <span
                  style={{
                    fontSize: "12.5px",
                    fontWeight: "600",
                    color: otpCountdown <= 0 ? "#b91c1c" : "#050B3B",
                    fontVariantNumeric: "tabular-nums"
                  }}
                >
                  {otpCountdown > 0
                    ? `Expires in ${formatTimer(otpCountdown)}`
                    : "OTP expired (00:00)"}
                </span>
                <button
                  type="button"
                  onClick={handleResend}
                  disabled={resendCooldown > 0 || resendLoading}
                  style={{
                    background: "none",
                    border: "none",
                    padding: 0,
                    fontSize: "12.5px",
                    color: resendCooldown > 0 ? "#94a3b8" : "#384FB8",
                    cursor: resendCooldown > 0 ? "not-allowed" : "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "4px",
                    fontWeight: "600"
                  }}
                >
                  {resendLoading ? (
                    <Loader2 size={12} className="spin" />
                  ) : (
                    <RotateCw size={12} />
                  )}
                  {resendCooldown > 0 ? `Resend OTP in ${resendCooldown}s` : "Resend OTP"}
                </button>
              </div>
            </div>

            <div style={{ display: "flex", gap: "10px", marginTop: "10px" }}>
              <button
                type="button"
                onClick={onClose}
                style={{
                  flex: 1,
                  padding: "10px",
                  borderRadius: "6px",
                  border: "1px solid #cbd5e1",
                  background: "#ffffff",
                  color: "#475569",
                  fontWeight: "600",
                  cursor: "pointer"
                }}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loading || otpCountdown <= 0 || code.length !== 6}
                style={{
                  flex: 2,
                  padding: "10px",
                  borderRadius: "6px",
                  border: "none",
                  background: "#050B3B",
                  color: "#ffffff",
                  fontWeight: "600",
                  cursor: loading || otpCountdown <= 0 || code.length !== 6 ? "not-allowed" : "pointer",
                  opacity: loading || otpCountdown <= 0 || code.length !== 6 ? 0.7 : 1,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "6px"
                }}
              >
                {loading && <Loader2 size={16} className="spin" />}
                <span>Verify and Proceed</span>
              </button>
            </div>
          </form>
        )}

        {/* MODE 2: CREATE PASSWORD */}
        {mode === "createPassword" && (
          <form onSubmit={handleCreatePassword} style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
            <div style={{ background: "#f8fafc", padding: "10px 14px", borderRadius: "6px", border: "1px solid #e2e8f0" }}>
              <span style={{ fontSize: "12px", color: "#64748b", display: "block" }}>Activating account for:</span>
              <strong style={{ fontSize: "14px", color: "#050B3B" }}>{email}</strong>
            </div>

            <div>
              <label style={{ display: "block", fontSize: "13px", fontWeight: "600", color: "#1e293b", marginBottom: "6px" }}>
                Create Password
              </label>
              <div style={{ position: "relative" }}>
                <Lock
                  size={16}
                  style={{ position: "absolute", left: "12px", top: "50%", transform: "translateY(-50%)", color: "#64748b" }}
                />
                <input
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Minimum 6 characters"
                  required
                  style={{
                    width: "100%",
                    padding: "10px 38px 10px 38px",
                    border: "1px solid #cbd5e1",
                    borderRadius: "6px",
                    fontSize: "14px",
                    boxSizing: "border-box"
                  }}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  style={{
                    position: "absolute",
                    right: "12px",
                    top: "50%",
                    transform: "translateY(-50%)",
                    background: "none",
                    border: "none",
                    color: "#64748b",
                    cursor: "pointer"
                  }}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <div>
              <label style={{ display: "block", fontSize: "13px", fontWeight: "600", color: "#1e293b", marginBottom: "6px" }}>
                Confirm Password
              </label>
              <div style={{ position: "relative" }}>
                <Lock
                  size={16}
                  style={{ position: "absolute", left: "12px", top: "50%", transform: "translateY(-50%)", color: "#64748b" }}
                />
                <input
                  type={showConfirmPassword ? "text" : "password"}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Re-enter your password"
                  required
                  style={{
                    width: "100%",
                    padding: "10px 38px 10px 38px",
                    border: "1px solid #cbd5e1",
                    borderRadius: "6px",
                    fontSize: "14px",
                    boxSizing: "border-box"
                  }}
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                  style={{
                    position: "absolute",
                    right: "12px",
                    top: "50%",
                    transform: "translateY(-50%)",
                    background: "none",
                    border: "none",
                    color: "#64748b",
                    cursor: "pointer"
                  }}
                >
                  {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <div style={{ display: "flex", gap: "10px", marginTop: "10px" }}>
              <button
                type="submit"
                disabled={loading || password.length < 6 || password !== confirmPassword}
                style={{
                  width: "100%",
                  padding: "11px",
                  borderRadius: "6px",
                  border: "none",
                  background: "#050B3B",
                  color: "#ffffff",
                  fontWeight: "700",
                  cursor: loading || password.length < 6 || password !== confirmPassword ? "not-allowed" : "pointer",
                  opacity: loading || password.length < 6 || password !== confirmPassword ? 0.7 : 1,
                  display: "inline-flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: "6px"
                }}
              >
                {loading && <Loader2 size={16} className="spin" />}
                <span>Activate Account & Save Password</span>
              </button>
            </div>
          </form>
        )}

        {/* MODE 3: ACTIVATION COMPLETE */}
        {mode === "done" && (
          <div style={{ textAlign: "center", padding: "16px 8px" }}>
            <div
              style={{
                width: "56px",
                height: "56px",
                borderRadius: "50%",
                background: "#dcfce7",
                color: "#16a34a",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                margin: "0 auto 16px auto"
              }}
            >
              <CheckCircle2 size={32} />
            </div>
            <h4 style={{ margin: "0 0 8px 0", fontSize: "18px", color: "#050B3B" }}>
              Account Successfully Activated!
            </h4>
            <p style={{ margin: "0 0 24px 0", fontSize: "14px", color: "#64748b", lineHeight: "1.5" }}>
              Your C-DAC QMS user account has been verified and your personal password has been securely saved in the database.
            </p>
            <button
              type="button"
              onClick={onClose}
              style={{
                width: "100%",
                padding: "11px",
                borderRadius: "6px",
                border: "none",
                background: "#050B3B",
                color: "#ffffff",
                fontWeight: "700",
                cursor: "pointer"
              }}
            >
              Proceed to Sign In
            </button>
          </div>
        )}
      </div>
    </Modal>
  );
}
