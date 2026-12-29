import { useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { ApiError } from "../lib/api";

export function LoginPage() {
  const { user, loading, login, verifyOtp, resendOtp } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState(import.meta.env.DEV ? "analyst@acme.local" : "");
  const [password, setPassword] = useState(import.meta.env.DEV ? "Customer123!" : "");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [challenge, setChallenge] = useState<{ id: string; sentTo: string } | null>(null);
  const [code, setCode] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  if (!loading && user) {
    if (user.mustChangePassword) return <Navigate to="/change-password" replace />;
    return <Navigate to={user.role === "platform_admin" ? "/dashboard" : "/cases"} replace />;
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const result = await login(email, password);
      if (result.mfaRequired) {
        setChallenge({ id: result.challengeId, sentTo: result.sentTo });
        setCode("");
        setPassword("");
        return;
      }
      navigate("/");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Login failed");
    } finally {
      setSubmitting(false);
    }
  }

  async function onVerify(e: FormEvent) {
    e.preventDefault();
    if (!challenge) return;
    setError(null);
    setNotice(null);
    setSubmitting(true);
    try {
      await verifyOtp(challenge.id, code.trim());
      navigate("/");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Verification failed");
    } finally {
      setSubmitting(false);
    }
  }

  async function onResend() {
    if (!challenge) return;
    setError(null);
    setNotice(null);
    try {
      const sentTo = await resendOtp(challenge.id);
      setChallenge({ ...challenge, sentTo });
      setNotice("A new code is on its way.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not send a new code");
    }
  }

  return (
    <div className="login-screen">
      <div className="login-bg" aria-hidden />
      <section className="login-hero" aria-label="DFIR Training Portal brand">
        <div className="login-hero-inner">
          <p className="login-hero-kicker">Customer portal</p>
          <h1 className="login-hero-title">DFIR TRAINING PORTAL</h1>
          <p className="login-hero-lead">
            Secure workspace for incident cases, evidence, and team deliverables — invite-only for
            your organization.
          </p>
        </div>
      </section>

      <section className="login-panel">
        <div className="login-panel-stack">
          <img
            className="brand-logo brand-logo--login"
            src="/brand/logo.svg"
            alt="DFIR Training Portal"
          />
          <div className="login-form-box">
            <h2>Sign in</h2>
            <p className="muted" style={{ marginTop: 0, marginBottom: "1.25rem" }}>
              Invite-only access for your organization.
            </p>
            {!error && new URLSearchParams(window.location.search).has("expired") && (
              <div className="alert error">Your session ended. Please sign in again.</div>
            )}
            {error && <div className="alert error">{error}</div>}
            {challenge ? (
              <form onSubmit={onVerify}>
                <p className="muted" style={{ marginTop: 0 }}>
                  We sent a 6-digit code to {challenge.sentTo}. It expires in 5 minutes.
                </p>
                {notice && <div className="alert">{notice}</div>}
                <label className="field">
                  <span>Sign-in code</span>
                  <input
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="\d{6}"
                    maxLength={6}
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                    autoFocus
                    required
                  />
                </label>
                <button
                  className="btn btn-accent"
                  type="submit"
                  disabled={submitting || code.length !== 6}
                  style={{ width: "100%" }}
                >
                  {submitting ? "Checking…" : "Verify and enter"}
                </button>
                <p style={{ marginTop: "0.75rem", display: "flex", gap: "1rem" }}>
                  <button type="button" className="btn btn-link" onClick={onResend}>
                    Send a new code
                  </button>
                  <button
                    type="button"
                    className="btn btn-link"
                    onClick={() => {
                      setChallenge(null);
                      setError(null);
                      setNotice(null);
                    }}
                  >
                    Back
                  </button>
                </p>
              </form>
            ) : (
              <form onSubmit={onSubmit}>
                <label className="field">
                  <span>Work email</span>
                  <input
                    type="email"
                    autoComplete="username"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    required
                  />
                </label>
                <label className="field">
                  <span>Password</span>
                  <input
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    required
                  />
                </label>
                <button className="btn btn-accent" type="submit" disabled={submitting} style={{ width: "100%" }}>
                  {submitting ? "Signing in…" : "Enter the desk"}
                </button>
              </form>
            )}
            {import.meta.env.DEV && (
              <p className="login-hint">
                Demo analyst: analyst@acme.local / Customer123!
                <br />
                Admin publish: admin@dfir.local / Admin123!
              </p>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}
