import { query } from "../db/pool.js";

export type AwardTier = "bronze" | "silver" | "gold" | "platinum";

export type AwardDef = {
  code: string;
  title: string;
  description: string;
  kind: "milestone" | "score" | "rank";
  tier: AwardTier;
  sort_order: number;
};

export type UserAward = {
  code: string;
  title: string;
  description: string;
  kind: string;
  tier: AwardTier;
  grantedAt: string;
};

const AWARD_SEED: AwardDef[] = [
  {
    code: "first_accept",
    title: "First blood",
    description: "First accepted training deliverable in your organization path.",
    kind: "milestone",
    tier: "bronze",
    sort_order: 10,
  },
  {
    code: "accepted_3",
    title: "Getting serious",
    description: "Three accepted deliverables.",
    kind: "milestone",
    tier: "bronze",
    sort_order: 20,
  },
  {
    code: "accepted_5",
    title: "Case closer",
    description: "Five accepted deliverables.",
    kind: "milestone",
    tier: "silver",
    sort_order: 30,
  },
  {
    code: "perfect_score",
    title: "Perfect report",
    description: "Accepted with a full max score on a deliverable.",
    kind: "score",
    tier: "gold",
    sort_order: 40,
  },
  {
    code: "points_100",
    title: "Century",
    description: "Reached 100 total training points in your organization.",
    kind: "score",
    tier: "silver",
    sort_order: 50,
  },
  {
    code: "points_250",
    title: "High performer",
    description: "Reached 250 total training points in your organization.",
    kind: "score",
    tier: "gold",
    sort_order: 60,
  },
  {
    code: "points_500",
    title: "Org ace",
    description: "Reached 500 total training points in your organization.",
    kind: "score",
    tier: "platinum",
    sort_order: 70,
  },
  {
    code: "org_top3",
    title: "Podium",
    description: "Reached top 3 on your organization team board.",
    kind: "rank",
    tier: "gold",
    sort_order: 80,
  },
  {
    code: "org_rank_1",
    title: "Team lead",
    description: "Reached #1 on your organization team board.",
    kind: "rank",
    tier: "platinum",
    sort_order: 90,
  },
];

/** Standing tier from total org points (bronze → platinum). */
export function standingTierFromPoints(totalScore: number): AwardTier | "unranked" {
  if (totalScore <= 0) return "unranked";
  if (totalScore < 100) return "bronze";
  if (totalScore < 250) return "silver";
  if (totalScore < 500) return "gold";
  return "platinum";
}

export async function ensureAwardDefinitions(): Promise<void> {
  for (const award of AWARD_SEED) {
    await query(
      `INSERT INTO award_definitions (code, title, description, kind, tier, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (code) DO UPDATE SET
         title = EXCLUDED.title,
         description = EXCLUDED.description,
         kind = EXCLUDED.kind,
         tier = EXCLUDED.tier,
         sort_order = EXCLUDED.sort_order`,
      [award.code, award.title, award.description, award.kind, award.tier, award.sort_order],
    );
  }
}

async function grantAward(userId: string, organizationId: string, awardCode: string): Promise<boolean> {
  const inserted = await query<{ id: string }>(
    `INSERT INTO user_awards (user_id, organization_id, award_code)
     VALUES ($1, $2, $3)
     ON CONFLICT (user_id, award_code) DO NOTHING
     RETURNING id`,
    [userId, organizationId, awardCode],
  );
  return Boolean(inserted.rows[0]);
}

export async function evaluateAwardsForUser(params: {
  userId: string;
  organizationId: string;
  lastAcceptedScore?: number | null;
  lastMaxScore?: number | null;
}): Promise<string[]> {
  const { userId, organizationId, lastAcceptedScore, lastMaxScore } = params;
  await ensureAwardDefinitions();

  const stats = await query<{
    total_score: string;
    accepted_count: string;
  }>(
    `SELECT COALESCE(SUM(s.score), 0)::text AS total_score,
            COUNT(*) FILTER (WHERE s.status = 'accepted')::text AS accepted_count
     FROM submissions s
     WHERE s.user_id = $1 AND s.status = 'accepted'`,
    [userId],
  );

  const totalScore = Number(stats.rows[0]?.total_score ?? 0);
  const acceptedCount = Number(stats.rows[0]?.accepted_count ?? 0);
  const newlyGranted: string[] = [];

  async function maybe(code: string, condition: boolean) {
    if (!condition) return;
    if (await grantAward(userId, organizationId, code)) {
      newlyGranted.push(code);
    }
  }

  await maybe("first_accept", acceptedCount >= 1);
  await maybe("accepted_3", acceptedCount >= 3);
  await maybe("accepted_5", acceptedCount >= 5);
  await maybe(
    "perfect_score",
    lastAcceptedScore != null &&
      lastMaxScore != null &&
      lastMaxScore > 0 &&
      lastAcceptedScore >= lastMaxScore,
  );
  await maybe("points_100", totalScore >= 100);
  await maybe("points_250", totalScore >= 250);
  await maybe("points_500", totalScore >= 500);

  const board = await query<{ user_id: string; total_score: string }>(
    `SELECT u.id AS user_id,
            COALESCE(SUM(s.score), 0)::text AS total_score
     FROM users u
     LEFT JOIN submissions s ON s.user_id = u.id AND s.status = 'accepted'
     WHERE u.organization_id = $1 AND u.role = 'analyst'
     GROUP BY u.id
     ORDER BY COALESCE(SUM(s.score), 0) DESC, u.display_name ASC`,
    [organizationId],
  );

  const rankIndex = board.rows.findIndex((row) => row.user_id === userId);
  const rank = rankIndex >= 0 ? rankIndex + 1 : null;
  const hasPoints = totalScore > 0;

  await maybe("org_top3", hasPoints && rank != null && rank <= 3);
  await maybe("org_rank_1", hasPoints && rank === 1);

  return newlyGranted;
}

export async function listAwardsForUsers(
  organizationId: string,
  userIds: string[],
): Promise<Map<string, UserAward[]>> {
  const map = new Map<string, UserAward[]>();
  if (userIds.length === 0) return map;

  const result = await query<{
    user_id: string;
    code: string;
    title: string;
    description: string;
    kind: string;
    tier: AwardTier;
    granted_at: string;
  }>(
    `SELECT ua.user_id, d.code, d.title, d.description, d.kind, d.tier, ua.granted_at
     FROM user_awards ua
     JOIN award_definitions d ON d.code = ua.award_code
     WHERE ua.organization_id = $1 AND ua.user_id = ANY($2::uuid[])
     ORDER BY d.sort_order ASC, ua.granted_at ASC`,
    [organizationId, userIds],
  );

  for (const row of result.rows) {
    const list = map.get(row.user_id) ?? [];
    list.push({
      code: row.code,
      title: row.title,
      description: row.description,
      kind: row.kind,
      tier: row.tier,
      grantedAt: row.granted_at,
    });
    map.set(row.user_id, list);
  }

  return map;
}

export async function listAwardCatalog(): Promise<AwardDef[]> {
  await ensureAwardDefinitions();
  const result = await query<AwardDef>(
    `SELECT code, title, description, kind, tier, sort_order
     FROM award_definitions
     ORDER BY sort_order ASC, title ASC`,
  );
  return result.rows;
}
