import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useAuth } from "../auth/AuthContext";
import { api } from "../lib/api";
import { TierBadge, tierLabel } from "./TierBadge";

type Tier = "unranked" | "bronze" | "silver" | "gold" | "platinum";

type Standing = {
  rank: number;
  displayName: string;
  totalScore: number;
  submissionsAccepted: number;
  standingTier: Tier;
};

type Snapshot = {
  tier: Tier;
  rank: number;
  totalScore: number;
};

const TIER_RANK: Record<Tier, number> = {
  unranked: 0,
  bronze: 1,
  silver: 2,
  gold: 3,
  platinum: 4,
};

function storageKey(userId: string) {
  return `dfir_portal_standing_v1_${userId}`;
}

function readSnapshot(userId: string): Snapshot | null {
  try {
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return null;
    return JSON.parse(raw) as Snapshot;
  } catch {
    return null;
  }
}

function writeSnapshot(userId: string, standing: Standing) {
  const snapshot: Snapshot = {
    tier: standing.standingTier,
    rank: standing.rank,
    totalScore: standing.totalScore,
  };
  localStorage.setItem(storageKey(userId), JSON.stringify(snapshot));
}

type RankUpEvent = {
  kind: "tier" | "board";
  standing: Standing;
  previousTier: Tier;
  previousRank: number;
};

/**
 * Watches org standing for analysts and pops a celebration when they tier-up
 * or climb the team board after DFIR accepts work.
 */
export function RankUpWatcher() {
  const { user } = useAuth();
  const [searchParams] = useSearchParams();
  const [event, setEvent] = useState<RankUpEvent | null>(null);
  const preview = searchParams.get("preview") === "rankup";

  useEffect(() => {
    if (preview) {
      setEvent({
        kind: "tier",
        standing: {
          rank: 2,
          displayName: user?.displayName ?? "You",
          totalScore: 250,
          submissionsAccepted: 3,
          standingTier: "gold",
        },
        previousTier: "silver",
        previousRank: 4,
      });
      return;
    }

    if (!user || user.role === "platform_admin") return;

    let cancelled = false;

    async function check() {
      try {
        const data = await api<{ standing: Standing | null }>("/api/leaderboard/me");
        if (cancelled || !data.standing) return;

        const standing = data.standing;
        const previous = readSnapshot(user!.id);

        if (!previous) {
          writeSnapshot(user!.id, standing);
          return;
        }

        const tierUp =
          TIER_RANK[standing.standingTier] > TIER_RANK[previous.tier] &&
          standing.totalScore > 0;
        const boardUp =
          standing.rank < previous.rank &&
          standing.totalScore > 0 &&
          previous.totalScore > 0;

        if (tierUp || boardUp) {
          setEvent({
            kind: tierUp ? "tier" : "board",
            standing,
            previousTier: previous.tier,
            previousRank: previous.rank,
          });
        }

        writeSnapshot(user!.id, standing);
      } catch {
        // Ignore transient standing check failures.
      }
    }

    void check();
    const timer = window.setInterval(() => void check(), 45_000);
    const onFocus = () => void check();
    window.addEventListener("focus", onFocus);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [user, preview]);

  if (!event) return null;

  const { standing, kind, previousTier, previousRank } = event;

  return (
    <div className="rankup-overlay" role="dialog" aria-modal="true" aria-labelledby="rankup-title">
      <div className="rankup-card">
        <p className="rankup-kicker">Rank up</p>
        <TierBadge tier={standing.standingTier} size="lg" />
        <h2 id="rankup-title">
          {kind === "tier"
            ? `You reached ${tierLabel(standing.standingTier)}!`
            : `You climbed to #${standing.rank}!`}
        </h2>
        <p className="rankup-copy">
          {kind === "tier"
            ? `Standing moved ${tierLabel(previousTier)} → ${tierLabel(standing.standingTier)} · ${standing.totalScore} pts · board #${standing.rank}`
            : `Board rank ${previousRank} → #${standing.rank} · ${standing.totalScore} pts · ${tierLabel(standing.standingTier)}`}
        </p>
        <div className="rankup-actions">
          <Link
            to="/leaderboard"
            className="btn btn-accent"
            onClick={() => setEvent(null)}
          >
            View team board
          </Link>
          <button type="button" className="btn btn-ghost" onClick={() => setEvent(null)}>
            Continue
          </button>
        </div>
      </div>
    </div>
  );
}
