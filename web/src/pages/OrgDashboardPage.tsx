import { useEffect, useState } from "react";
import { TierBadge } from "../components/TierBadge";
import { api, ApiError } from "../lib/api";

type Tier = "unranked" | "bronze" | "silver" | "gold" | "platinum";

type MemberCase = {
  caseId: string;
  deliverableCount: number;
  submitted: number;
  accepted: number;
  score: number;
};

type Member = {
  rank: number;
  userId: string;
  displayName: string;
  email: string;
  submitted: number;
  accepted: number;
  pending: number;
  revision: number;
  totalScore: number;
  lastSubmittedAt: string | null;
  standingTier: Tier;
  notSubmitted: boolean;
  cases: MemberCase[];
};

type Dashboard = {
  organization: { id: string; name: string | null };
  summary: {
    memberCount: number;
    totalDeliverables: number;
    membersWithSubmissions: number;
    membersNotSubmitted: number;
    pendingReview: number;
    awaitingRevision: number;
    averageScore: number;
  };
  cases: { id: string; title: string; deliverableCount: number; membersSubmitted: number }[];
  members: Member[];
};

function formatWhen(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleString();
}

function caseStatus(c: MemberCase): { label: string; className: string } {
  if (c.submitted === 0) return { label: "not submitted", className: "locked" };
  if (c.submitted < c.deliverableCount) return { label: "partly submitted", className: "medium" };
  if (c.accepted >= c.deliverableCount) return { label: "accepted", className: "completed" };
  return { label: "in review", className: "medium" };
}

export function OrgDashboardPage() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<Dashboard>("/api/org/dashboard")
      .then((d) => setData(d))
      .catch((err) => setError(err instanceof ApiError ? err.message : "Failed to load dashboard"))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <p className="muted">Loading team dashboard…</p>;
  if (error) return <div className="alert error">{error}</div>;
  if (!data) return null;

  const { summary } = data;
  const submitted = data.members.filter((m) => !m.notSubmitted);
  const notSubmitted = data.members.filter((m) => m.notSubmitted);
  const caseTitle = new Map(data.cases.map((c) => [c.id, c.title]));

  return (
    <div className="my-results">
      <p className="page-kicker">{data.organization.name ?? "Your organization"}</p>
      <h1 className="page-title">Team dashboard</h1>
      <p className="page-lead muted">
        Who has submitted, who hasn&apos;t, and how your analysts rank. Analysts upload their own
        work; DFIR reviews and scores it.
      </p>

      <div className="dash-stats my-results-stats">
        <div className="dash-stat">
          <span className="dash-stat-value">{summary.memberCount}</span>
          <span className="dash-stat-label">Analysts</span>
        </div>
        <div className="dash-stat dash-stat--ok">
          <span className="dash-stat-value">{summary.membersWithSubmissions}</span>
          <span className="dash-stat-label">Have submitted</span>
        </div>
        <div className="dash-stat dash-stat--warn">
          <span className="dash-stat-value">{summary.membersNotSubmitted}</span>
          <span className="dash-stat-label">Not submitted</span>
        </div>
        <div className="dash-stat dash-stat--warn">
          <span className="dash-stat-value">{summary.pendingReview}</span>
          <span className="dash-stat-label">Awaiting review</span>
        </div>
        <div className="dash-stat">
          <span className="dash-stat-value">{summary.awaitingRevision}</span>
          <span className="dash-stat-label">Needs revision</span>
        </div>
        <div className="dash-stat dash-stat--ok">
          <span className="dash-stat-value">{summary.averageScore}</span>
          <span className="dash-stat-label">Average points</span>
        </div>
      </div>

      <section className="my-results-section">
        <div className="case-detail-section-heading">
          <div>
            <p className="page-kicker">Ranking</p>
            <h2>Submitted work</h2>
          </div>
          <span className="case-detail-count">{submitted.length}</span>
        </div>

        {submitted.length === 0 && (
          <p className="muted">Nobody on your team has submitted yet.</p>
        )}

        <div className="my-results-list">
          {submitted.map((m) => (
            <article key={m.userId} className="my-results-card">
              <header className="my-results-card-head">
                <div>
                  <h3>
                    <span className="my-results-person">
                      <span className="my-results-rank">#{m.rank}</span>
                      <TierBadge tier={m.standingTier} size="sm" />
                      {m.displayName}
                    </span>
                  </h3>
                  <p className="muted">{m.email}</p>
                </div>
                <div className="my-results-case-score">
                  <strong>{m.totalScore}</strong>
                  <span className="muted">pts · {m.accepted} accepted</span>
                </div>
              </header>
              <ul className="my-results-deliverables">
                {m.cases
                  .filter((c) => c.submitted > 0)
                  .map((c) => {
                    const st = caseStatus(c);
                    return (
                      <li key={c.caseId}>
                        <div>
                          <strong>{caseTitle.get(c.caseId) ?? "Case"}</strong>
                          <span className={`status ${st.className}`}>
                            {st.label}
                            {c.accepted > 0 ? ` · ${c.score} pts` : ""}
                          </span>
                        </div>
                        <p className="muted my-results-meta">
                          {c.submitted}/{c.deliverableCount} deliverables submitted
                        </p>
                      </li>
                    );
                  })}
              </ul>
              <p className="muted my-results-meta">
                Last submission {formatWhen(m.lastSubmittedAt)}
                {m.revision > 0 ? ` · ${m.revision} need revision` : ""}
                {m.pending > 0 ? ` · ${m.pending} awaiting review` : ""}
              </p>
            </article>
          ))}
        </div>
      </section>

      {notSubmitted.length > 0 && (
        <section className="my-results-section">
          <div className="case-detail-section-heading">
            <div>
              <p className="page-kicker">Not started</p>
              <h2>Not submitted yet</h2>
            </div>
            <span className="case-detail-count">{notSubmitted.length}</span>
          </div>
          <div className="my-results-list">
            {notSubmitted.map((m) => (
              <article key={m.userId} className="my-results-card my-results-card--pending">
                <header className="my-results-card-head">
                  <div>
                    <h3>
                      <span className="my-results-person">
                        <span className="my-results-rank">#{m.rank}</span>
                        {m.displayName}
                      </span>
                    </h3>
                    <p className="muted">{m.email}</p>
                  </div>
                  <div className="my-results-case-score">
                    <strong>{m.totalScore}</strong>
                    <span className="muted">pts</span>
                  </div>
                </header>
              </article>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
