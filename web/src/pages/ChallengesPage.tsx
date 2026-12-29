import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, ApiError } from "../lib/api";

type ChallengeListItem = {
  id: string;
  title: string;
  slug: string;
  difficulty: string;
  points: number;
  sort_order: number;
  progress_status: "locked" | "available" | "completed";
  score: number;
};

export function ChallengesPage() {
  const [challenges, setChallenges] = useState<ChallengeListItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<{ challenges: ChallengeListItem[] }>("/api/challenges")
      .then((data) => setChallenges(data.challenges))
      .catch((err) => setError(err instanceof ApiError ? err.message : "Failed to load"))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <p className="muted">Loading your case path…</p>;
  if (error) return <div className="alert error">{error}</div>;

  const nextUp = challenges.find((c) => c.progress_status === "available");

  return (
    <div>
      <p className="page-kicker">Training desk</p>
      <h1 className="page-title">Your case path</h1>
      <p className="page-lead">
        Cases unlock in order — finish one briefing to open the next. This is a guided DFIR practice
        track for your company, not a public lab marketplace.
      </p>

      {nextUp && (
        <p className="muted" style={{ marginTop: "-1rem", marginBottom: "1.5rem" }}>
          Up next: <strong style={{ color: "var(--al-ink)" }}>{nextUp.title}</strong>
        </p>
      )}

      <ol className="case-path">
        {challenges.map((c, index) => {
          const locked = c.progress_status === "locked";
          const inner = (
            <>
              <div className="case-rail">
                <span className="case-index">{String(index + 1).padStart(2, "0")}</span>
              </div>
              <div className="case-body">
                <div className="case-meta">
                  <span className={`status ${c.difficulty}`}>{c.difficulty}</span>
                  <span className={`status ${c.progress_status}`}>{c.progress_status}</span>
                  <span className="muted">
                    {c.points} pts · scored {c.score}
                  </span>
                </div>
                <h2 className="case-title">{c.title}</h2>
                <div className="case-actions">
                  {locked ? (
                    <span className="muted">Locked until the previous case is complete</span>
                  ) : (
                    <span className="btn btn-accent">
                      {c.progress_status === "completed" ? "Review briefing" : "Open briefing"}
                    </span>
                  )}
                </div>
              </div>
            </>
          );

          return (
            <li key={c.id} className={`case-step is-${c.progress_status}`}>
              {locked ? (
                inner
              ) : (
                <Link to={`/challenges/${c.id}`} className="case-step-link">
                  {inner}
                </Link>
              )}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
