import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../lib/api";

type DashboardSummary = {
  organizationCount: number;
  analystCount: number;
  publishedCases: number;
  pendingReviews: number;
  acceptedSubmissions: number;
};

type PlatformOrg = {
  id: string;
  name: string;
  slug: string;
  staffCount: number;
  pendingReviews: number;
  acceptedSubmissions: number;
  publishedCases: number;
  clientOrganizationCount: number;
};

type ClientCaseProgress = {
  id: string;
  title: string;
  usersSubmitted: number;
  analystCount: number;
};

type ClientProgress = {
  id: string;
  name: string;
  slug: string;
  analystCount: number;
  publishedCases: number;
  draftCases: number;
  deliverableCount: number;
  expectedSubmissions: number;
  submittedCount: number;
  acceptedCount: number;
  revisionCount: number;
  pendingCount: number;
  totalScore: number;
  progressPercent: number;
  usersSubmittedCount: number;
  cases: ClientCaseProgress[];
};

type RecentRow = {
  id: string;
  status: string;
  score: number | null;
  submitted_at: string | null;
  analyst_name: string;
  deliverable_title: string;
  case_title: string;
  org_name: string;
};

type ActivityOrg = { id: string; name: string; slug: string };

type UserSubmission = {
  id: string;
  status: string;
  score: number | null;
  submittedAt: string | null;
  caseTitle: string;
  deliverableTitle: string;
};

type UserActivity = {
  id: string;
  email: string;
  displayName: string;
  role: string;
  organizationId: string;
  orgName: string;
  createdAt: string;
  totalScore: number;
  acceptedCount: number;
  pendingCount: number;
  revisionCount: number;
  submittedCount: number;
  ticketCount: number;
  openTicketCount: number;
  lastActivityAt: string | null;
  recentSubmissions: UserSubmission[];
};

function formatWhen(iso: string | null) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString();
  } catch {
    return iso;
  }
}

function statusBadgeClass(status: string) {
  if (status === "accepted") return "completed";
  if (status === "revision_requested") return "hard";
  return "medium";
}

export function StaffDashboardPage() {
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [platform, setPlatform] = useState<PlatformOrg | null>(null);
  const [clients, setClients] = useState<ClientProgress[]>([]);
  const [recent, setRecent] = useState<RecentRow[]>([]);
  const [activityOrgs, setActivityOrgs] = useState<ActivityOrg[]>([]);
  const [userActivity, setUserActivity] = useState<UserActivity[]>([]);
  const [activityOrgFilter, setActivityOrgFilter] = useState("all");
  const [recentOrgFilter, setRecentOrgFilter] = useState("all");
  const [recentStatusFilter, setRecentStatusFilter] = useState("all");
  const [activityLoading, setActivityLoading] = useState(true);
  const [activityError, setActivityError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<{
      summary: DashboardSummary;
      platform: PlatformOrg | null;
      clients: ClientProgress[];
      recentActivity: RecentRow[];
    }>("/api/admin/dashboard")
      .then((data) => {
        setSummary(data.summary);
        setPlatform(data.platform);
        setClients(data.clients);
        setRecent(data.recentActivity);
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Failed to load dashboard"))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    setActivityLoading(true);
    setActivityError(null);
    const query =
      activityOrgFilter === "all"
        ? ""
        : `?organizationId=${encodeURIComponent(activityOrgFilter)}`;
    api<{
      organizations: ActivityOrg[];
      users: UserActivity[];
    }>(`/api/admin/user-activity${query}`)
      .then((data) => {
        setActivityOrgs(data.organizations);
        setUserActivity(data.users);
      })
      .catch((err) =>
        setActivityError(err instanceof ApiError ? err.message : "Failed to load user activity"),
      )
      .finally(() => setActivityLoading(false));
  }, [activityOrgFilter]);

  const recentOrgs = useMemo(() => {
    return [...new Set(recent.map((row) => row.org_name))].sort();
  }, [recent]);

  const filteredRecent = useMemo(() => {
    return recent.filter((row) => {
      if (recentOrgFilter !== "all" && row.org_name !== recentOrgFilter) return false;
      if (recentStatusFilter !== "all" && row.status !== recentStatusFilter) return false;
      return true;
    });
  }, [recent, recentOrgFilter, recentStatusFilter]);

  if (loading) return <p className="muted">Loading staff dashboard…</p>;
  if (error) return <div className="alert error">{error}</div>;
  if (!summary) return null;

  return (
    <div>
      <section className="portal-hero portal-hero--staff">
        <div className="portal-hero-content">
          <p className="portal-hero-kicker">DFIR command desk</p>
          <h1 className="portal-hero-title">Client progress</h1>
          <p className="portal-hero-lead">
            {platform?.name ?? "The DFIR team"} reviews submissions, requests revisions, and publishes
            training cases for client organizations.
          </p>
        </div>
        <div className="portal-hero-summary" aria-label={`${summary.pendingReviews} pending reviews`}>
          <strong>{String(summary.pendingReviews).padStart(2, "0")}</strong>
          <span>Pending reviews</span>
        </div>
      </section>

      <div className="dash-stats dash-stats--staff">
        <Link to="/admin/users" className="dash-stat dash-stat--link" title="Manage client organizations and their logins">
          <span className="dash-stat-value">{summary.organizationCount}</span>
          <span className="dash-stat-label">Client orgs</span>
        </Link>
        <Link to="/admin/users" className="dash-stat dash-stat--link" title="Manage client analyst logins">
          <span className="dash-stat-value">{summary.analystCount}</span>
          <span className="dash-stat-label">Client analysts</span>
        </Link>
        <Link to="/admin" className="dash-stat dash-stat--link" title="Open published cases">
          <span className="dash-stat-value">{summary.publishedCases}</span>
          <span className="dash-stat-label">Published cases</span>
        </Link>
        <Link to="/admin/reviews" className="dash-stat dash-stat--warn dash-stat--link" title="Review pending submissions">
          <span className="dash-stat-value">{summary.pendingReviews}</span>
          <span className="dash-stat-label">Pending reviews</span>
        </Link>
        <Link to="/admin/reviews" className="dash-stat dash-stat--ok dash-stat--link" title="Open submission reviews">
          <span className="dash-stat-value">{summary.acceptedSubmissions}</span>
          <span className="dash-stat-label">Accepted</span>
        </Link>
      </div>

      <div className="stack-sm" style={{ marginBottom: "1.5rem" }}>
        <button
          type="button"
          className="btn btn-accent"
          onClick={() => {
            document.getElementById("user-activity")?.scrollIntoView({
              behavior: "smooth",
              block: "start",
            });
          }}
        >
          User Activity
        </button>
        <Link to="/admin/reviews" className="btn btn-accent">
          Submission reviews
        </Link>
        <Link to="/admin" className="btn btn-accent">
          Publish cases
        </Link>
        <Link to="/cases" className="btn btn-ghost">
          Browse cases
        </Link>
      </div>

      {platform && (
        <section className="card dash-platform-panel" style={{ marginBottom: "1rem" }}>
          <article className="dash-client dash-client--platform">
            <div className="dash-client-head">
              <div>
                <p className="dash-client-kicker">Platform · admin company</p>
                <h3 className="dash-client-name">{platform.name}</h3>
                <p className="dash-client-sub muted">
                  Owns publish, accept, revision, and user provisioning for all client orgs.
                </p>
              </div>
              <div className="dash-client-pct dash-client-pct--platform" aria-label="Platform desk">
                <strong>DFIR</strong>
                <span>Desk</span>
              </div>
            </div>
            <div className="dash-client-meta">
              <span>Staff {platform.staffCount}</span>
              <span>Client orgs {platform.clientOrganizationCount}</span>
              <span>Published cases {platform.publishedCases}</span>
              <span className={platform.pendingReviews > 0 ? "dash-meta-warn" : ""}>
                Pending review {platform.pendingReviews}
              </span>
              <span>Accepted {platform.acceptedSubmissions}</span>
            </div>
            <div className="stack-sm" style={{ marginTop: "1rem" }}>
              <Link to="/admin/reviews" className="btn btn-accent">
                Review submissions
              </Link>
              <Link to="/admin" className="btn btn-ghost">
                Publish cases
              </Link>
            </div>
          </article>
        </section>
      )}

      <section className="card dash-orgs-panel" style={{ marginBottom: "1rem" }}>
        <h2>Client organizations</h2>
        <p className="muted" style={{ marginTop: 0 }}>
          Per org: how many users have submitted at least once, and per published case how many
          users turned work in. Reviewed by {platform?.name ?? "The DFIR team"}.
        </p>
        {clients.length === 0 && <p className="muted">No client organizations yet.</p>}
        <div className="dash-client-list">
          {clients.map((c) => (
            <article key={c.id} className="dash-client">
              <div className="dash-client-head">
                <div>
                  <p className="dash-client-kicker">Client organization</p>
                  <h3 className="dash-client-name">{c.name}</h3>
                  <p className="dash-client-sub muted">
                    {c.slug} · {c.analystCount} analyst{c.analystCount === 1 ? "" : "s"} ·{" "}
                    {c.publishedCases} published
                    {c.draftCases > 0 ? ` · ${c.draftCases} draft` : ""}
                  </p>
                </div>
                <div
                  className="dash-client-pct"
                  aria-label={`${c.usersSubmittedCount} of ${c.analystCount} users submitted`}
                >
                  <strong>
                    {c.usersSubmittedCount}/{c.analystCount}
                  </strong>
                  <span>Users submitted</span>
                </div>
              </div>
              <div className="dash-bar" aria-hidden>
                <div
                  className="dash-bar-fill"
                  style={{
                    width: `${
                      c.analystCount > 0
                        ? Math.min(100, Math.round((c.usersSubmittedCount / c.analystCount) * 100))
                        : 0
                    }%`,
                  }}
                />
              </div>
              <div className="dash-client-meta">
                <span>
                  Users submitted {c.usersSubmittedCount} / {c.analystCount}
                </span>
                <span>
                  Accepted {c.acceptedCount}
                  {c.expectedSubmissions > 0 ? ` / ${c.expectedSubmissions} expected` : ""}
                </span>
                <span className={c.pendingCount > 0 ? "dash-meta-warn" : ""}>
                  Pending review {c.pendingCount}
                </span>
                <span>Revisions {c.revisionCount}</span>
                <span>Score {c.totalScore}</span>
              </div>
              {c.cases.length > 0 && (
                <ul className="dash-case-submitters">
                  {c.cases.map((caseRow) => (
                    <li key={caseRow.id}>
                      <span className="dash-case-submitters-title">{caseRow.title}</span>
                      <span className="dash-case-submitters-count">
                        {caseRow.usersSubmitted} / {caseRow.analystCount} users
                      </span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="stack-sm" style={{ marginTop: "0.85rem" }}>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    setActivityOrgFilter(c.id);
                    document.getElementById("user-activity")?.scrollIntoView({
                      behavior: "smooth",
                      block: "start",
                    });
                  }}
                >
                  View user activity
                </button>
              </div>
            </article>
          ))}
        </div>
      </section>

      <section id="user-activity" className="card dash-user-activity" style={{ marginBottom: "1rem" }}>
        <div className="admin-user-list-heading">
          <div>
            <h2 style={{ marginBottom: 0 }}>User activity</h2>
            <p className="muted" style={{ margin: "0.35rem 0 0" }}>
              Per-user submissions, scores, and tickets. Filter by client organization.
            </p>
          </div>
          <label className="field admin-user-filter">
            <span>Filter by org</span>
            <select
              value={activityOrgFilter}
              onChange={(e) => setActivityOrgFilter(e.target.value)}
            >
              <option value="all">All client organizations</option>
              {activityOrgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        {activityError && <div className="alert error">{activityError}</div>}
        {activityLoading && <p className="muted">Loading user activity…</p>}
        {!activityLoading && !activityError && userActivity.length === 0 && (
          <p className="muted">No client users for this filter.</p>
        )}

        <div className="dash-user-activity-list">
          {userActivity.map((user) => (
            <article key={user.id} className="dash-user-activity-card">
              <div className="dash-user-activity-head">
                <div>
                  <h3>{user.displayName}</h3>
                  <p className="muted" style={{ margin: 0 }}>
                    {user.email} · {user.orgName} · {user.role.replaceAll("_", " ")}
                  </p>
                </div>
                <div className="dash-user-activity-score">
                  <strong>{user.totalScore}</strong>
                  <span>pts</span>
                </div>
              </div>
              <div className="dash-client-meta">
                <span>Submitted {user.submittedCount}</span>
                <span>Accepted {user.acceptedCount}</span>
                <span className={user.pendingCount > 0 ? "dash-meta-warn" : ""}>
                  Pending {user.pendingCount}
                </span>
                <span>Revisions {user.revisionCount}</span>
                <span>
                  Tickets {user.ticketCount}
                  {user.openTicketCount > 0 ? ` (${user.openTicketCount} open)` : ""}
                </span>
                <span>Last activity {formatWhen(user.lastActivityAt)}</span>
              </div>
              {user.recentSubmissions.length > 0 ? (
                <ul className="dash-user-submission-list">
                  {user.recentSubmissions.map((s) => (
                    <li key={s.id}>
                      <div>
                        <strong>{s.caseTitle}</strong>
                        <span className="muted"> · {s.deliverableTitle}</span>
                      </div>
                      <div className="dash-user-submission-meta">
                        <span className={`badge ${statusBadgeClass(s.status)}`}>{s.status}</span>
                        <span className="muted">
                          {s.score != null ? `${s.score} pts` : "—"} · {formatWhen(s.submittedAt)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted" style={{ marginBottom: 0 }}>
                  No submissions yet.
                </p>
              )}
            </article>
          ))}
        </div>
      </section>

      <section className="card">
        <h2>Recent client activity</h2>
        <div className="admin-reviews-toolbar">
          <label className="field admin-reviews-org">
            <span>Organization</span>
            <select
              value={recentOrgFilter}
              onChange={(e) => setRecentOrgFilter(e.target.value)}
              aria-label="Filter recent activity by organization"
            >
              <option value="all">All organizations</option>
              {recentOrgs.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="field admin-reviews-org">
            <span>Status</span>
            <select
              value={recentStatusFilter}
              onChange={(e) => setRecentStatusFilter(e.target.value)}
              aria-label="Filter recent activity by status"
            >
              <option value="all">All statuses</option>
              <option value="submitted">Submitted</option>
              <option value="under_review">Under review</option>
              <option value="accepted">Accepted</option>
              <option value="revision_requested">Revision requested</option>
            </select>
          </label>
        </div>
        {filteredRecent.length === 0 && <p className="muted">No submissions match this filter.</p>}
        {filteredRecent.length > 0 && (
          <table className="table">
            <thead>
              <tr>
                <th>When</th>
                <th>Organization</th>
                <th>Analyst</th>
                <th>Case</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {filteredRecent.map((r) => (
                <tr key={r.id}>
                  <td>{formatWhen(r.submitted_at)}</td>
                  <td>{r.org_name}</td>
                  <td>{r.analyst_name}</td>
                  <td>
                    {r.case_title}
                    <div className="muted" style={{ fontSize: "0.8rem" }}>
                      {r.deliverable_title}
                    </div>
                  </td>
                  <td>
                    <span className={`badge ${statusBadgeClass(r.status)}`}>{r.status}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {summary.pendingReviews > 0 && (
          <p style={{ marginTop: "1rem" }}>
            <Link to="/admin/reviews" className="btn btn-accent">
              Review {summary.pendingReviews} pending submission
              {summary.pendingReviews === 1 ? "" : "s"}
            </Link>
          </p>
        )}
      </section>
    </div>
  );
}
