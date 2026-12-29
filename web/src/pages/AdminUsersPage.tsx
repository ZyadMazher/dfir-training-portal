import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useAuth } from "../auth/AuthContext";
import { api, ApiError } from "../lib/api";

type Org = { id: string; name: string; slug: string };

type AdminUser = {
  id: string;
  email: string;
  display_name: string;
  role: "platform_admin" | "org_admin" | "analyst";
  organization_id: string;
  org_name: string;
  created_at: string;
};

export function AdminUsersPage() {
  const { user: currentUser } = useAuth();
  const [orgs, setOrgs] = useState<Org[]>([]);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const [userOrgId, setUserOrgId] = useState("");
  const [userEmail, setUserEmail] = useState("");
  const [userDisplayName, setUserDisplayName] = useState("");
  const [userPassword, setUserPassword] = useState("");
  const [userPhone, setUserPhone] = useState("");
  const [userMfaChannel, setUserMfaChannel] = useState<"email" | "sms">("email");
  const [userRole, setUserRole] = useState<AdminUser["role"]>("analyst");
  const [userMustChange, setUserMustChange] = useState(true);
  const [userListOrgFilter, setUserListOrgFilter] = useState("all");

  const reload = useCallback(async () => {
    const [o, u] = await Promise.all([
      api<{ organizations: Org[] }>("/api/admin/organizations"),
      api<{ users: AdminUser[] }>("/api/admin/users"),
    ]);
    setOrgs(o.organizations);
    setUsers(u.users);
    if (o.organizations[0]) {
      setUserOrgId((current) => current || o.organizations[0].id);
    }
  }, []);

  useEffect(() => {
    reload()
      .catch((err) => setError(err instanceof ApiError ? err.message : "Failed to load"))
      .finally(() => setLoading(false));
  }, [reload]);

  async function createUser(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    try {
      const created = await api<{
        email: string;
        displayName: string;
        role: string;
        orgName: string;
      }>("/api/admin/users", {
        method: "POST",
        body: JSON.stringify({
          organizationId: userOrgId,
          email: userEmail,
          displayName: userDisplayName,
          password: userPassword,
          role: userRole,
          mustChangePassword: userMustChange,
          phone: userPhone.trim() || undefined,
          mfaChannel: userMfaChannel,
        }),
      });
      setMessage(
        `Login created for ${created.displayName} (${created.email}) at ${created.orgName} · role ${created.role}. Share the temporary password securely${
          userMustChange ? "; they will be asked to choose their own at first login" : ""
        }.`,
      );
      setUserEmail("");
      setUserDisplayName("");
      setUserPassword("");
      setUserPhone("");
      setUserMfaChannel("email");
      setUserRole("analyst");
      await reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Create user failed");
    }
  }

  async function removeUser(target: AdminUser) {
    if (target.id === currentUser?.id) {
      setError("You cannot remove your own login.");
      return;
    }

    const confirmed = window.confirm(
      `Remove login for "${target.display_name}" (${target.email})?\n\nThey will no longer be able to sign in. Their submissions and awards are removed; any support tickets they opened stay and are reassigned to you.`,
    );
    if (!confirmed) return;

    setError(null);
    setMessage(null);
    setRemovingId(target.id);
    try {
      await api(`/api/admin/users/${target.id}`, { method: "DELETE" });
      setMessage(`Removed ${target.display_name} (${target.email}).`);
      await reload();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Remove user failed");
    } finally {
      setRemovingId(null);
    }
  }

  const filteredUsers =
    userListOrgFilter === "all"
      ? users
      : users.filter((u) => u.organization_id === userListOrgFilter);

  if (loading) return <p className="muted">Loading users…</p>;

  return (
    <div>
      <p className="page-kicker">Platform admin</p>
      <h1 className="page-title">Users</h1>
      <p className="page-lead muted">
        Create one login per person, tied to a client organization. They only see that company’s
        cases and team board.
      </p>

      {message && <div className="alert success">{message}</div>}
      {error && <div className="alert error">{error}</div>}

      <section className="card" style={{ marginBottom: "1rem" }}>
        <h2>Create login</h2>
        <form onSubmit={(e) => void createUser(e)} className="admin-user-form">
          <label className="field">
            <span>Organization</span>
            <select value={userOrgId} onChange={(e) => setUserOrgId(e.target.value)} required>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Display name</span>
            <input
              value={userDisplayName}
              onChange={(e) => setUserDisplayName(e.target.value)}
              minLength={2}
              required
            />
          </label>
          <label className="field">
            <span>Email (login)</span>
            <input
              type="email"
              value={userEmail}
              onChange={(e) => setUserEmail(e.target.value)}
              autoComplete="off"
              required
            />
          </label>
          <label className="field">
            <span>Temporary password</span>
            <input
              type="text"
              value={userPassword}
              onChange={(e) => setUserPassword(e.target.value)}
              minLength={12}
              autoComplete="new-password"
              required
            />
          </label>
          <label className="field admin-user-enforce">
            <input
              type="checkbox"
              checked={userMustChange}
              onChange={(e) => setUserMustChange(e.target.checked)}
            />
            <span>Require them to choose their own password at first login</span>
          </label>
          <label className="field">
            <span>Mobile number for sign-in codes (optional)</span>
            <input
              type="tel"
              placeholder="+9665XXXXXXXX"
              value={userPhone}
              onChange={(e) => setUserPhone(e.target.value)}
              autoComplete="off"
            />
          </label>
          <label className="field">
            <span>Send sign-in codes by</span>
            <select
              value={userMfaChannel}
              onChange={(e) => setUserMfaChannel(e.target.value as "email" | "sms")}
            >
              <option value="email">Email</option>
              <option value="sms" disabled={!userPhone.trim()}>
                Text message (needs a mobile number)
              </option>
            </select>
          </label>
          <label className="field">
            <span>Role</span>
            <select
              value={userRole}
              onChange={(e) => setUserRole(e.target.value as AdminUser["role"])}
            >
              <option value="analyst">Analyst (client trainee)</option>
              <option value="org_admin">Org admin (client)</option>
              <option value="platform_admin">Platform admin (DFIR)</option>
            </select>
          </label>
          <div className="admin-user-form-actions">
            <button className="btn btn-accent" type="submit">
              Create login
            </button>
          </div>
        </form>
      </section>

      <section className="card">
        <div className="admin-user-list-heading">
          <div>
            <h2 style={{ marginBottom: 0 }}>Existing logins</h2>
          </div>
          <label className="field admin-user-filter">
            <span>Filter by org</span>
            <select
              value={userListOrgFilter}
              onChange={(e) => setUserListOrgFilter(e.target.value)}
            >
              <option value="all">All organizations</option>
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        {filteredUsers.length === 0 && <p className="muted">No users yet.</p>}
        <table className="table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Organization</th>
              <th>Role</th>
              <th>Created</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {filteredUsers.map((u) => {
              const isSelf = u.id === currentUser?.id;
              return (
                <tr key={u.id}>
                  <td>{u.display_name}</td>
                  <td>{u.email}</td>
                  <td>{u.org_name}</td>
                  <td>
                    <span className="badge locked">{u.role.replaceAll("_", " ")}</span>
                  </td>
                  <td className="muted">{new Date(u.created_at).toLocaleDateString()}</td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-ghost"
                      disabled={isSelf || removingId === u.id}
                      title={isSelf ? "You cannot remove your own login" : "Remove this login"}
                      onClick={() => void removeUser(u)}
                    >
                      {removingId === u.id ? "Removing…" : "Remove"}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
    </div>
  );
}
