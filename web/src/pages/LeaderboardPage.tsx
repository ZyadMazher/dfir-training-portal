import { useEffect, useState } from "react";
import { TierBadge, tierLabel } from "../components/TierBadge";
import { api, ApiError } from "../lib/api";

type Tier = "unranked" | "bronze" | "silver" | "gold" | "platinum";

type Award = {
  code: string;
  title: string;
  description: string;
  kind: string;
  tier: Tier;
  grantedAt: string;
};

type AwardCatalogItem = {
  code: string;
  title: string;
  description: string;
  kind: string;
  tier: Tier;
  sort_order: number;
};

type TierLadderItem = {
  tier: Exclude<Tier, "unranked">;
  minPoints: number;
  label: string;
};

type Row = {
  rank: number | null;
  userId: string;
  displayName: string;
  totalScore: number;
  submissionsAccepted: number;
  standingTier: Tier;
  isYou: boolean;
  awards: Award[];
};

export function LeaderboardPage() {
  const [rows, setRows] = useState<Row[]>([]);
  const [you, setYou] = useState<Row | null>(null);
  const [catalog, setCatalog] = useState<AwardCatalogItem[]>([]);
  const [tierLadder, setTierLadder] = useState<TierLadderItem[]>([]);
  const [orgName, setOrgName] = useState<string | null>(null);
  const [selfOnly, setSelfOnly] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api<{
      organization: { name: string | null };
      view?: "self" | "org";
      leaderboard: Row[];
      you: Row | null;
      awardCatalog: AwardCatalogItem[];
      tierLadder: TierLadderItem[];
    }>("/api/leaderboard")
      .then((data) => {
        setRows(data.leaderboard);
        setYou(data.you);
        setCatalog(data.awardCatalog ?? []);
        setTierLadder(data.tierLadder ?? []);
        setOrgName(data.organization.name);
        setSelfOnly(data.view === "self");
      })
      .catch((err) => setError(err instanceof ApiError ? err.message : "Failed to load"))
      .finally(() => setLoading(false));
  }, []);

  if (loading) return <p className="muted">Loading team board…</p>;
  if (error) return <div className="alert error">{error}</div>;

  const earnedCodes = new Set(you?.awards.map((a) => a.code) ?? []);
  const nextTier = tierLadder.find(
    (step) => you != null && you.totalScore < step.minPoints,
  );
  const progressMax = nextTier?.minPoints ?? tierLadder[tierLadder.length - 1]?.minPoints ?? 500;
  const progressPct =
    you == null
      ? 0
      : Math.min(100, Math.round((you.totalScore / Math.max(progressMax, 1)) * 100));

  return (
    <div className="team-board-page">
      <header className="team-board-hero">
        <div>
          <p className="page-kicker">{selfOnly ? "Your progress" : "Inside your org only"}</p>
          <h1 className="page-title">Team board</h1>
          <p className="page-lead">
            {selfOnly ? (
              <>
                Climb the bronze → platinum ladder at{" "}
                <strong>{orgName ?? "your organization"}</strong>. Only you see your own tier and
                points.
              </>
            ) : (
              <>
                Climb the bronze → platinum ladder inside{" "}
                <strong>{orgName ?? "your organization"}</strong>. Points and awards never cross
                to other clients.
              </>
            )}
          </p>
        </div>
        <div className="tier-ladder-strip" aria-label="Standing tiers">
          {(tierLadder.length
            ? tierLadder
            : [
                { tier: "bronze" as const, minPoints: 1, label: "Bronze" },
                { tier: "silver" as const, minPoints: 100, label: "Silver" },
                { tier: "gold" as const, minPoints: 250, label: "Gold" },
                { tier: "platinum" as const, minPoints: 500, label: "Platinum" },
              ]
          ).map((step) => (
            <div
              key={step.tier}
              className={`tier-ladder-step ${
                you?.standingTier === step.tier ? "is-current" : ""
              }`}
            >
              <TierBadge tier={step.tier} size="sm" />
              <span>{step.label}</span>
              <small>{step.minPoints}+ pts</small>
            </div>
          ))}
        </div>
      </header>

      {you && (
        <section className="team-board-you">
          <TierBadge tier={you.standingTier} size="lg" />
          <div className="team-board-you-copy">
            <p className="page-kicker">Your standing</p>
            <h2>
              {tierLabel(you.standingTier)}
              {you.rank != null && <span className="muted"> · rank #{you.rank}</span>}
            </h2>
            <p className="muted" style={{ margin: 0 }}>
              {you.totalScore} pts · {you.submissionsAccepted} accepted · {you.awards.length}{" "}
              award{you.awards.length === 1 ? "" : "s"}
            </p>
            <div className="team-board-progress" aria-hidden>
              <div className="team-board-progress-fill" style={{ width: `${progressPct}%` }} />
            </div>
            <p className="team-board-progress-label muted">
              {nextTier
                ? `${Math.max(0, nextTier.minPoints - you.totalScore)} pts to ${nextTier.label}`
                : "Top standing unlocked"}
            </p>
          </div>
          <div className="team-board-you-awards">
            {you.awards.length === 0 ? (
              <p className="muted">No awards yet — get a deliverable accepted.</p>
            ) : (
              you.awards.map((award) => (
                <div
                  key={award.code}
                  className={`award-emblem award-emblem--${award.tier}`}
                  title={award.description}
                >
                  <TierBadge tier={award.tier} size="sm" />
                  <span>{award.title}</span>
                </div>
              ))
            )}
          </div>
        </section>
      )}

      {!selfOnly && (
      <section className="team-board-standings">
        <div className="team-board-section-head">
          <h2>Standings</h2>
        </div>
        <ul className="rank-list">
          {rows.length === 0 && (
            <li className="rank-row">
              <span className="muted">No scores yet — open the first case.</span>
            </li>
          )}
          {rows.map((row) => (
            <li key={row.userId} className={`rank-row ${row.isYou ? "is-you" : ""}`}>
              <div className="rank-place">
                <TierBadge
                  tier={row.standingTier}
                  size="md"
                  title={`${tierLabel(row.standingTier)} · #${row.rank}`}
                />
                <span className={`rank-num ${row.rank != null && row.rank <= 3 && row.totalScore > 0 ? `is-podium-${row.rank}` : ""}`}>
                  #{row.rank}
                </span>
              </div>
              <div className="rank-person">
                <strong>
                  {row.displayName}
                  {row.isYou ? " · you" : ""}
                </strong>
                <span className={`standing-pill standing-${row.standingTier}`}>
                  {tierLabel(row.standingTier)}
                </span>
                {row.awards.length > 0 && (
                  <div className="award-chip-row award-chip-row--compact">
                    {row.awards.slice(0, 5).map((award) => (
                      <span
                        key={award.code}
                        className={`award-emblem award-emblem--compact award-emblem--${award.tier}`}
                        title={`${award.title}: ${award.description}`}
                      >
                        <TierBadge tier={award.tier} size="sm" />
                        <span>{award.title}</span>
                      </span>
                    ))}
                    {row.awards.length > 5 && (
                      <span className="award-chip award-more">+{row.awards.length - 5}</span>
                    )}
                  </div>
                )}
              </div>
              <span className="rank-score">{row.totalScore} pts</span>
              <span className="rank-done">{row.submissionsAccepted} accepted</span>
            </li>
          ))}
        </ul>
      </section>
      )}

      {catalog.length > 0 && (
        <section className="team-board-catalog">
          <div className="team-board-section-head">
            <h2>Achievement emblems</h2>
            <span className="muted">Bronze → platinum</span>
          </div>
          <ul className="award-catalog-grid">
            {catalog.map((item) => {
              const earned = earnedCodes.has(item.code);
              return (
                <li
                  key={item.code}
                  className={`award-catalog-card award-catalog-card--${item.tier} ${
                    earned ? "is-earned" : "is-locked"
                  }`}
                >
                  <div>
                    <div className="award-catalog-title-row">
                      <TierBadge tier={item.tier} size="sm" />
                      <strong>{item.title}</strong>
                    </div>
                    <p>{item.description}</p>
                    <div className="award-catalog-meta">
                      <span className={`standing-pill standing-${item.tier}`}>
                        {tierLabel(item.tier)}
                      </span>
                      <span className="award-catalog-status">
                        {earned ? "Earned" : "Locked"}
                      </span>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
