import { Router } from "express";
import { query } from "../db/pool.js";
import {
  ensureAwardDefinitions,
  listAwardCatalog,
  listAwardsForUsers,
  standingTierFromPoints,
} from "../lib/awards.js";
import { type AuthedRequest, requireAuth } from "../middleware/auth.js";

export const leaderboardRouter = Router();

leaderboardRouter.get("/", requireAuth, async (req: AuthedRequest, res) => {
  await ensureAwardDefinitions();

  const organizationId = req.user!.organizationId;

  const result = await query<{
    user_id: string;
    display_name: string;
    total_score: number;
    submissions_accepted: number;
  }>(
    `SELECT u.id AS user_id,
            u.display_name,
            COALESCE(SUM(s.score), 0)::int AS total_score,
            COUNT(*) FILTER (WHERE s.status = 'accepted')::int AS submissions_accepted
     FROM users u
     LEFT JOIN submissions s ON s.user_id = u.id AND s.status = 'accepted'
     WHERE u.organization_id = $1 AND u.role = 'analyst'
     GROUP BY u.id, u.display_name
     ORDER BY total_score DESC, submissions_accepted DESC, u.display_name ASC`,
    [organizationId],
  );

  const awardsByUser = await listAwardsForUsers(
    organizationId,
    result.rows.map((row) => row.user_id),
  );

  const catalog = await listAwardCatalog();

  const org = await query<{ name: string }>(
    `SELECT name FROM organizations WHERE id = $1`,
    [organizationId],
  );

  const leaderboard = result.rows.map((row, index) => ({
    rank: index + 1,
    userId: row.user_id,
    displayName: row.display_name,
    totalScore: row.total_score,
    submissionsAccepted: row.submissions_accepted,
    standingTier: standingTierFromPoints(row.total_score),
    isYou: row.user_id === req.user!.id,
    awards: awardsByUser.get(row.user_id) ?? [],
  }));

  const you = leaderboard.find((row) => row.isYou) ?? null;

  // Analysts only see their own tier and points: no teammates, no scores, no rank.
  const selfOnly = req.user!.role === "analyst";

  return res.json({
    organization: { id: organizationId, name: org.rows[0]?.name ?? null },
    view: selfOnly ? "self" : "org",
    leaderboard: selfOnly ? [] : leaderboard,
    you: selfOnly && you ? { ...you, rank: null } : you,
    awardCatalog: catalog,
    tierLadder: [
      { tier: "bronze", minPoints: 1, label: "Bronze" },
      { tier: "silver", minPoints: 100, label: "Silver" },
      { tier: "gold", minPoints: 250, label: "Gold" },
      { tier: "platinum", minPoints: 500, label: "Platinum" },
    ],
  });
});

leaderboardRouter.get("/me", requireAuth, async (req: AuthedRequest, res) => {
  if (req.user!.role === "platform_admin") {
    return res.json({ standing: null });
  }

  const organizationId = req.user!.organizationId;
  const result = await query<{
    user_id: string;
    display_name: string;
    total_score: number;
    submissions_accepted: number;
  }>(
    `SELECT u.id AS user_id,
            u.display_name,
            COALESCE(SUM(s.score), 0)::int AS total_score,
            COUNT(*) FILTER (WHERE s.status = 'accepted')::int AS submissions_accepted
     FROM users u
     LEFT JOIN submissions s ON s.user_id = u.id AND s.status = 'accepted'
     WHERE u.organization_id = $1 AND u.role = 'analyst'
     GROUP BY u.id, u.display_name
     ORDER BY total_score DESC, submissions_accepted DESC, u.display_name ASC`,
    [organizationId],
  );

  const index = result.rows.findIndex((row) => row.user_id === req.user!.id);
  if (index < 0) {
    return res.json({ standing: null });
  }

  const row = result.rows[index];
  return res.json({
    standing: {
      rank: index + 1,
      displayName: row.display_name,
      totalScore: row.total_score,
      submissionsAccepted: row.submissions_accepted,
      standingTier: standingTierFromPoints(row.total_score),
    },
  });
});
