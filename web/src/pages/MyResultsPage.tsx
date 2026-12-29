import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../lib/api";

type DeliverableResult = {
  deliverableId: string;
  title: string;
  maxScore: number;
  submissionId: string;
  status: string;
  score: number | null;
  reviewerNotes: string | null;
  submittedAt: string | null;
  reviewedAt: string | null;
};

type CaseResult = {
  caseId: string;
  title: string;
  summary: string | null;
  caseStatus: string;
  earnedPoints: number;
  maxPoints: number;
  deliverables: DeliverableResult[];
};

type ResultsPayload = {
  summary: {
    totalEarned: number;
    acceptedCount: number;
    pendingCount: number;
    revisionCount: number;
  };
  reviewedCases: CaseResult[];
  awaitingCases: CaseResult[];
};

function statusClass(status: string): string {
  if (status === "accepted") return "completed";
  if (status === "revision_requested") return "high";
  return "medium";
}

function formatWhen(value: string | null): string {
  if (!value) return "—";
  return new Date(value).toLocaleString();
}

export function MyResultsPage() {
  const [data, setData] = useState<ResultsPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<ResultsPayload>("/api/me/results")
      .then(setData)
      .catch((err) => setError(err instanceof ApiError ? err.message : "Failed to load"))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <p className="muted">Loading your results…</p>;
  if (error) return <div className="alert error">{error}</div>;
  if (!data) return null;

  const { summary, reviewedCases, awaitingCases } = data;

  return (
    <div className="my-results">
      <p className="page-kicker">Your training</p>
      <h1 className="page-title">My results</h1>
      <p className="page-lead muted">
        Reviewed cases and scores from DFIR. Open a case to revisit the briefing or resubmit if
        revision was requested.
      </p>

      <div className="dash-stats my-results-stats">
        <div className="dash-stat dash-stat--ok">
          <span className="dash-stat-value">{summary.totalEarned}</span>
          <span className="dash-stat-label">Points earned</span>
        </div>
        <div className="dash-stat">
          <span className="dash-stat-value">{summary.acceptedCount}</span>
          <span className="dash-stat-label">Accepted</span>
        </div>
        <div className="dash-stat dash-stat--warn">
          <span className="dash-stat-value">{summary.pendingCount}</span>
          <span className="dash-stat-label">Awaiting review</span>
        </div>
        <div className="dash-stat">
          <span className="dash-stat-value">{summary.revisionCount}</span>
          <span className="dash-stat-label">Needs revision</span>
        </div>
      </div>

      <section className="my-results-section">
        <div className="case-detail-section-heading">
          <div>
            <p className="page-kicker">Reviewed</p>
            <h2>Scored by DFIR</h2>
          </div>
          <span className="case-detail-count">{reviewedCases.length}</span>
        </div>

        {reviewedCases.length === 0 && (
          <p className="muted">No reviewed submissions yet. After DFIR scores your work, it appears here.</p>
        )}

        <div className="my-results-list">
          {reviewedCases.map((c) => (
            <article key={c.caseId} className="my-results-card">
              <header className="my-results-card-head">
                <div>
                  <h3>
                    <Link to={`/cases/${c.caseId}`}>{c.title}</Link>
                  </h3>
                  {c.summary && <p className="muted">{c.summary}</p>}
                </div>
                <div className="my-results-case-score">
                  <strong>
                    {c.earnedPoints} / {c.maxPoints}
                  </strong>
                  <span className="muted">pts on this case</span>
                </div>
              </header>
              <ul className="my-results-deliverables">
                {c.deliverables
                  .filter(
                    (d) => d.status === "accepted" || d.status === "revision_requested",
                  )
                  .map((d) => (
                    <li key={d.deliverableId}>
                      <div>
                        <strong>{d.title}</strong>
                        <span className={`status ${statusClass(d.status)}`}>
                          {d.status.replaceAll("_", " ")}
                          {d.score != null ? ` · ${d.score}/${d.maxScore}` : ""}
                        </span>
                      </div>
                      {d.reviewerNotes && (
                        <p className="muted my-results-note">DFIR: {d.reviewerNotes}</p>
                      )}
                      <p className="muted my-results-meta">
                        Reviewed {formatWhen(d.reviewedAt)}
                      </p>
                    </li>
                  ))}
              </ul>
              <Link to={`/cases/${c.caseId}`} className="btn btn-ghost">
                Open case
              </Link>
            </article>
          ))}
        </div>
      </section>

      {awaitingCases.length > 0 && (
        <section className="my-results-section">
          <div className="case-detail-section-heading">
            <div>
              <p className="page-kicker">In flight</p>
              <h2>Awaiting DFIR review</h2>
            </div>
            <span className="case-detail-count">{awaitingCases.length}</span>
          </div>
          <div className="my-results-list">
            {awaitingCases.map((c) => (
              <article key={`await-${c.caseId}`} className="my-results-card my-results-card--pending">
                <header className="my-results-card-head">
                  <div>
                    <h3>
                      <Link to={`/cases/${c.caseId}`}>{c.title}</Link>
                    </h3>
                  </div>
                </header>
                <ul className="my-results-deliverables">
                  {c.deliverables
                    .filter((d) => d.status === "submitted" || d.status === "under_review")
                    .map((d) => (
                      <li key={d.deliverableId}>
                        <div>
                          <strong>{d.title}</strong>
                          <span className={`status ${statusClass(d.status)}`}>
                            {d.status.replaceAll("_", " ")}
                          </span>
                        </div>
                        <p className="muted my-results-meta">
                          Submitted {formatWhen(d.submittedAt)}
                        </p>
                      </li>
                    ))}
                </ul>
              </article>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
