import { Router } from "express";
import { query } from "../db/pool.js";
import { standingTierFromPoints } from "../lib/awards.js";
import { type AuthedRequest, requireAuth, requireRole } from "../middleware/auth.js";

export const orgRouter = Router();

orgRouter.use(requireAuth, requireRole("org_admin"));

const SUBMITTED = `('submitted', 'under_review', 'accepted', 'revision_requested')`;

/** Team progress for the org admin's own organization only. */
orgRouter.get("/dashboard", async (req: AuthedRequest, res) => {
  const organizationId = req.user!.organizationId;

  const org = await query<{ name: string }>(`SELECT name FROM organizations WHERE id = $1`, [
    organizationId,
  ]);

  const cases = await query<{ id: string; title: string; deliverable_count: string }>(
    `SELECT c.id, c.title, COUNT(d.id)::text AS deliverable_count
     FROM cases c
     LEFT JOIN deliverables d ON d.case_id = c.id
     WHERE c.organization_id = $1 AND c.status = 'published'
     GROUP BY c.id
     ORDER BY c.sort_order ASC, c.created_at ASC`,
    [organizationId],
  );

  const members = await query<{ id: string; display_name: string; email: string }>(
    `SELECT id, display_name, email FROM users
     WHERE organization_id = $1 AND role = 'analyst'
     ORDER BY display_name ASC`,
    [organizationId],
  );

  const progress = await query<{
    user_id: string;
    case_id: string;
    submitted: string;
    accepted: string;
    pending: string;
    revision: string;
    score: string;
    last_submitted_at: string | null;
  }>(
    `SELECT s.user_id, d.case_id,
            COUNT(*) FILTER (WHERE s.status IN ${SUBMITTED})::text AS submitted,
            COUNT(*) FILTER (WHERE s.status = 'accepted')::text AS accepted,
            COUNT(*) FILTER (WHERE s.status IN ('submitted', 'under_review'))::text AS pending,
            COUNT(*) FILTER (WHERE s.status = 'revision_requested')::text AS revision,
            COALESCE(SUM(s.score) FILTER (WHERE s.status = 'accepted'), 0)::text AS score,
            MAX(s.submitted_at) AS last_submitted_at
     FROM submissions s
     JOIN deliverables d ON d.id = s.deliverable_id
     JOIN cases c ON c.id = d.case_id
     WHERE c.organization_id = $1 AND c.status = 'published'
     GROUP BY s.user_id, d.case_id`,
    [organizationId],
  );

  const deliverableCounts = new Map(cases.rows.map((c) => [c.id, Number(c.deliverable_count)]));
  const totalDeliverables = [...deliverableCounts.values()].reduce((a, b) => a + b, 0);

  const rows = members.rows.map((m) => {
    const perCase = new Map<string, (typeof progress.rows)[number]>();
    for (const p of progress.rows) if (p.user_id === m.id) perCase.set(p.case_id, p);

    let submitted = 0;
    let accepted = 0;
    let pending = 0;
    let revision = 0;
    let totalScore = 0;
    let lastSubmittedAt: string | null = null;
    for (const p of perCase.values()) {
      submitted += Number(p.submitted);
      accepted += Number(p.accepted);
      pending += Number(p.pending);
      revision += Number(p.revision);
      totalScore += Number(p.score);
      if (p.last_submitted_at && (!lastSubmittedAt || p.last_submitted_at > lastSubmittedAt)) {
        lastSubmittedAt = p.last_submitted_at;
      }
    }

    return {
      userId: m.id,
      displayName: m.display_name,
      email: m.email,
      submitted,
      accepted,
      pending,
      revision,
      totalScore,
      lastSubmittedAt,
      cases: cases.rows.map((c) => {
        const p = perCase.get(c.id);
        return {
          caseId: c.id,
          deliverableCount: deliverableCounts.get(c.id) ?? 0,
          submitted: Number(p?.submitted ?? 0),
          accepted: Number(p?.accepted ?? 0),
          score: Number(p?.score ?? 0),
        };
      }),
    };
  });

  // Same ordering as the team board so ranks match what analysts see.
  rows.sort(
    (a, b) =>
      b.totalScore - a.totalScore ||
      b.accepted - a.accepted ||
      a.displayName.localeCompare(b.displayName),
  );

  const ranked = rows.map((row, index) => ({
    rank: index + 1,
    ...row,
    standingTier: standingTierFromPoints(row.totalScore),
    notSubmitted: row.submitted === 0,
  }));

  return res.json({
    organization: { id: organizationId, name: org.rows[0]?.name ?? null },
    summary: {
      memberCount: ranked.length,
      totalDeliverables,
      membersWithSubmissions: ranked.filter((r) => r.submitted > 0).length,
      membersNotSubmitted: ranked.filter((r) => r.submitted === 0).length,
      pendingReview: ranked.reduce((sum, r) => sum + r.pending, 0),
      awaitingRevision: ranked.reduce((sum, r) => sum + r.revision, 0),
      averageScore:
        ranked.length === 0
          ? 0
          : Math.round(ranked.reduce((sum, r) => sum + r.totalScore, 0) / ranked.length),
    },
    cases: cases.rows.map((c) => ({
      id: c.id,
      title: c.title,
      deliverableCount: Number(c.deliverable_count),
      membersSubmitted: ranked.filter((r) =>
        r.cases.some((rc) => rc.caseId === c.id && rc.deliverableCount > 0 && rc.submitted >= rc.deliverableCount),
      ).length,
    })),
    members: ranked,
  });
});
