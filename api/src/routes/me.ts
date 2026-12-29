import { Router } from "express";
import { query } from "../db/pool.js";
import { isPlatformAdmin } from "../lib/auth.js";
import { type AuthedRequest, requireAuth } from "../middleware/auth.js";

export const meRouter = Router();

meRouter.use(requireAuth);

/** Client view: own submissions / scores by case (not for platform staff). */
meRouter.get("/results", async (req: AuthedRequest, res) => {
  const user = req.user!;

  if (isPlatformAdmin(user.role)) {
    return res.status(403).json({
      error: "Platform admins score submissions on Reviews; use a client account for My results",
    });
  }

  const rows = await query<{
    case_id: string;
    case_title: string;
    case_summary: string | null;
    case_status: string;
    deliverable_id: string;
    deliverable_title: string;
    max_score: number;
    submission_id: string;
    status: string;
    score: number | null;
    reviewer_notes: string | null;
    submitted_at: string | null;
    reviewed_at: string | null;
  }>(
    `SELECT c.id AS case_id, c.title AS case_title, c.summary AS case_summary, c.status AS case_status,
            d.id AS deliverable_id, d.title AS deliverable_title, d.max_score,
            s.id AS submission_id, s.status, s.score, s.reviewer_notes,
            s.submitted_at, s.reviewed_at
     FROM submissions s
     JOIN deliverables d ON d.id = s.deliverable_id
     JOIN cases c ON c.id = d.case_id
     WHERE s.user_id = $1
       AND c.organization_id = $2
       AND s.status IN ('submitted', 'under_review', 'accepted', 'revision_requested')
     ORDER BY COALESCE(s.reviewed_at, s.submitted_at, s.updated_at) DESC, d.sort_order ASC`,
    [user.id, user.organizationId],
  );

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

  const byCase = new Map<string, CaseResult>();

  for (const row of rows.rows) {
    let caseRow = byCase.get(row.case_id);
    if (!caseRow) {
      caseRow = {
        caseId: row.case_id,
        title: row.case_title,
        summary: row.case_summary,
        caseStatus: row.case_status,
        earnedPoints: 0,
        maxPoints: 0,
        deliverables: [],
      };
      byCase.set(row.case_id, caseRow);
    }

    const maxScore = Number(row.max_score);
    const score = row.score == null ? null : Number(row.score);
    caseRow.maxPoints += maxScore;
    if (row.status === "accepted" && score != null) {
      caseRow.earnedPoints += score;
    }

    caseRow.deliverables.push({
      deliverableId: row.deliverable_id,
      title: row.deliverable_title,
      maxScore,
      submissionId: row.submission_id,
      status: row.status,
      score,
      reviewerNotes: row.reviewer_notes,
      submittedAt: row.submitted_at,
      reviewedAt: row.reviewed_at,
    });
  }

  const cases = [...byCase.values()];
  const reviewed = cases.filter((c) =>
    c.deliverables.some((d) => d.status === "accepted" || d.status === "revision_requested"),
  );
  const awaiting = cases.filter((c) =>
    c.deliverables.some((d) => d.status === "submitted" || d.status === "under_review"),
  );

  const allDeliverables = rows.rows;
  const summary = {
    totalEarned: allDeliverables
      .filter((r) => r.status === "accepted" && r.score != null)
      .reduce((sum, r) => sum + Number(r.score), 0),
    acceptedCount: allDeliverables.filter((r) => r.status === "accepted").length,
    pendingCount: allDeliverables.filter(
      (r) => r.status === "submitted" || r.status === "under_review",
    ).length,
    revisionCount: allDeliverables.filter((r) => r.status === "revision_requested").length,
  };

  return res.json({ summary, reviewedCases: reviewed, awaitingCases: awaiting });
});
