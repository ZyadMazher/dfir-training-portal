import { useState, type FormEvent } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { api, ApiError, setToken, type AuthUser } from "../lib/api";

/** Shown to logins created with a temporary password until the user picks their own. */
export function ChangePasswordPage() {
  const { user, loading, refresh, logout } = useAuth();
  const navigate = useNavigate();
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (loading) return <p className="muted" style={{ padding: "2rem" }}>Loading…</p>;
  if (!user) return <Navigate to="/login" replace />;
  if (!user.mustChangePassword) return <Navigate to="/" replace />;

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (newPassword !== confirmPassword) {
      setError("The new passwords do not match.");
      return;
    }
    setSubmitting(true);
    try {
      const data = await api<{ token: string; user: AuthUser }>("/api/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setToken(data.token);
      await refresh();
      navigate("/", { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not change password");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="login-screen">
      <div className="login-bg" aria-hidden />
      <section className="login-panel">
        <div className="login-panel-stack">
          <img
            className="brand-logo brand-logo--login"
            src="/brand/logo.svg"
            alt="DFIR Training Portal"
          />
          <div className="login-form-box">
            <h2>Choose your password</h2>
            <p className="muted" style={{ marginTop: 0, marginBottom: "1.25rem" }}>
              Your login was created with a temporary password. Set your own to continue.
            </p>
            {error && <div className="alert error">{error}</div>}
            <form onSubmit={onSubmit}>
              <label className="field">
                <span>Temporary password</span>
                <input
                  type="password"
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  required
                />
              </label>
              <label className="field">
                <span>New password (12+ characters, letters and numbers)</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  minLength={12}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                />
              </label>
              <label className="field">
                <span>Repeat new password</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  minLength={12}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                />
              </label>
              <button
                className="btn btn-accent"
                type="submit"
                disabled={submitting}
                style={{ width: "100%" }}
              >
                {submitting ? "Saving…" : "Save password"}
              </button>
            </form>
            <p className="login-hint">
              <button type="button" className="btn btn-ghost" onClick={logout}>
                Sign out
              </button>
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
