import { useCallback, useEffect, useState } from "react";
import { api, ApiError } from "../lib/api";

type AccessRequest = {
  id: string;
  status: "pending" | "approved" | "denied";
  requestedAt: string;
  decidedAt: string | null;
  decidedByName: string | null;
  caseId: string;
  caseTitle: string;
  organizationName: string;
  userEmail: string;
  userDisplayName: string;
};

type Filter = "pending" | "approved" | "denied" | "all";

export function AdminAccessPage() {
  const [filter, setFilter] = useState<Filter>("pending");
  const [requests, setRequests] = useState<AccessRequest[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async (status: Filter) => {
    setLoading(true);
    try {
      const data = await api<{ requests: AccessRequest[] }>(
        `/api/admin/access-requests?status=${status}`,
      );
      setRequests(data.requests);
      setError(null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Failed to load requests");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(filter);
  }, [filter, load]);

  async function decide(request: AccessRequest, status: "approved" | "denied") {
    setBusyId(request.id);
    setError(null);
    setMessage(null);
    try {
      await api(`/api/admin/access-requests/${request.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status }),
      });
      setMessage(
        `${status === "approved" ? "Approved" : "Declined"} ${request.userDisplayName} for “${request.caseTitle}”.`,
      );
      await load(filter);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Update failed");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div>
      <p className="page-kicker">Platform admin</p>
      <h1 className="page-title">Case access</h1>
      <p className="page-lead muted">
        Trainees request each case before it opens. Approve to open the case for that person only.
      </p>

      {message && <div className="alert success">{message}</div>}
      {error && <div className="alert error">{error}</div>}

      <section className="card">
        <label className="field admin-access-filter">
          <span>Show</span>
          <select
            value={filter}
            onChange={(e) => setFilter(e.target.value as Filter)}
            aria-label="Filter access requests"
          >
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="denied">Declined</option>
            <option value="all">All</option>
          </select>
        </label>

        {loading ? (
          <p className="muted">Loading requests…</p>
        ) : requests.length === 0 ? (
          <p className="muted">
            {filter === "pending" ? "No requests waiting for approval." : "No requests."}
          </p>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Trainee</th>
                <th>Organization</th>
                <th>Case</th>
                <th>Requested</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {requests.map((r) => (
                <tr key={r.id}>
                  <td>
                    {r.userDisplayName}
                    <div className="muted">{r.userEmail}</div>
                  </td>
                  <td>{r.organizationName}</td>
                  <td>{r.caseTitle}</td>
                  <td className="muted">{new Date(r.requestedAt).toLocaleString()}</td>
                  <td>
                    <span className={`badge access-${r.status}`}>
                      {r.status === "denied" ? "declined" : r.status}
                    </span>
                    {r.decidedByName && <div className="muted">by {r.decidedByName}</div>}
                  </td>
                  <td className="admin-access-actions">
                    {r.status !== "approved" && (
                      <button
                        type="button"
                        className="btn btn-accent"
                        disabled={busyId === r.id}
                        onClick={() => void decide(r, "approved")}
                      >
                        Approve
                      </button>
                    )}
                    {r.status === "pending" && (
                      <button
                        type="button"
                        className="btn btn-ghost"
                        disabled={busyId === r.id}
                        onClick={() => void decide(r, "denied")}
                      >
                        Decline
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
