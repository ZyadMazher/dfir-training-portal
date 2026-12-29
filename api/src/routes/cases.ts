import { Router } from "express";
import { query } from "../db/pool.js";
import { recordAuditEvent } from "../lib/audit.js";
import { isOrgAdmin, isPlatformAdmin } from "../lib/auth.js";
import { getCaseAccessStatus } from "../lib/caseAccess.js";
import { computeCasePathStatuses, type PathStatus } from "../lib/casePath.js";
import {
  evidenceDir,
  MISSING_FILE_MESSAGE,
  storedFileExists,
  storedFilePath,
} from "../lib/storage.js";
import { type AuthedRequest, requireAuth } from "../middleware/auth.js";
import { requireUuidParam } from "../middleware/validate.js";

export const casesRouter = Router();

casesRouter.use(requireAuth);

const PATH_SUBMITTED_STATUSES = `('submitted', 'under_review', 'accepted', 'revision_requested')`;

async function loadOrgCasePathRows(organizationId: string, userId: string) {
  const result = await query<{
    id: string;
    sort_order: number;
    deliverable_count: string;
    submitted_count: string;
  }>(
    `SELECT c.id, c.sort_order,
            COUNT(d.id)::text AS deliverable_count,
            COUNT(s.id) FILTER (
              WHERE s.status IN ${PATH_SUBMITTED_STATUSES} AND s.user_id = $2
            )::text AS submitted_count
     FROM cases c
     LEFT JOIN deliverables d ON d.case_id = c.id
     LEFT JOIN submissions s ON s.deliverable_id = d.id AND s.user_id = $2
     WHERE c.organization_id = $1 AND c.status = 'published'
     GROUP BY c.id
     ORDER BY c.sort_order ASC, c.created_at ASC`,
    [organizationId, userId],
  );

  return result.rows.map((row) => ({
    id: row.id,
    sortOrder: Number(row.sort_order),
    deliverableCount: Number(row.deliverable_count),
    submittedCount: Number(row.submitted_count),
  }));
}

// A case counts as open for the org lead once DFIR has opened it for at least one analyst in the org.
async function openCaseIdsForOrg(organizationId: string): Promise<Set<string>> {
  const result = await query<{ case_id: string }>(
    `SELECT DISTINCT car.case_id
     FROM case_access_requests car
     JOIN users u ON u.id = car.user_id
     WHERE car.organization_id = $1 AND car.status = 'approved' AND u.role = 'analyst'`,
    [organizationId],
  );
  return new Set(result.rows.map((row) => row.case_id));
}

async function pathStatusForCase(
  user: NonNullable<AuthedRequest["user"]>,
  caseId: string,
  organizationId: string,
): Promise<PathStatus> {
  if (isPlatformAdmin(user.role)) return "available";
  if (isOrgAdmin(user.role)) {
    return (await openCaseIdsForOrg(organizationId)).has(caseId) ? "available" : "locked";
  }
  const rows = await loadOrgCasePathRows(organizationId, user.id);
  const statuses = computeCasePathStatuses(rows);
  return statuses.get(caseId) ?? "locked";
}

async function getCaseForUser(caseId: string, user: NonNullable<AuthedRequest["user"]>) {
  const result = await query<{
    id: string;
    organization_id: string;
    title: string;
    slug: string;
    summary: string | null;
    body_md: string;
    status: string;
    due_at: string | null;
    published_at: string | null;
    sort_order: number;
  }>(
    `SELECT id, organization_id, title, slug, summary, body_md, status, due_at, published_at, sort_order
     FROM cases WHERE id = $1`,
    [caseId],
  );
  const row = result.rows[0];
  if (!row) return null;
  if (!isPlatformAdmin(user.role) && row.organization_id !== user.organizationId) {
    return null;
  }
  if (!isPlatformAdmin(user.role) && row.status !== "published") {
    return null;
  }
  return row;
}

casesRouter.get("/", async (req: AuthedRequest, res) => {
  const user = req.user!;
  const orgFilter = isPlatformAdmin(user.role) ? null : user.organizationId;
  const statusFilter = isPlatformAdmin(user.role) ? null : "published";

  const result = await query<{
    id: string;
    title: string;
    slug: string;
    summary: string | null;
    status: string;
    due_at: string | null;
    published_at: string | null;
    organization_id: string;
    org_name: string;
    sort_order: number;
    max_points: string;
    earned_points: string;
    deliverable_count: string;
    accepted_count: string;
    submitted_count: string;
    access_status: string;
  }>(
    `SELECT c.id, c.title, c.slug, c.summary, c.status, c.due_at, c.published_at,
            c.organization_id, o.name AS org_name, c.sort_order,
            COALESCE(car.status, 'none') AS access_status,
            COALESCE(SUM(d.max_score), 0)::text AS max_points,
            COALESCE(SUM(s.score) FILTER (
              WHERE s.status = 'accepted' AND s.user_id = $3
            ), 0)::text AS earned_points,
            COUNT(d.id)::text AS deliverable_count,
            COUNT(s.id) FILTER (
              WHERE s.status = 'accepted' AND s.user_id = $3
            )::text AS accepted_count,
            COUNT(s.id) FILTER (
              WHERE s.status IN ('submitted', 'under_review', 'accepted', 'revision_requested')
                AND s.user_id = $3
            )::text AS submitted_count
     FROM cases c
     JOIN organizations o ON o.id = c.organization_id
     LEFT JOIN deliverables d ON d.case_id = c.id
     LEFT JOIN submissions s ON s.deliverable_id = d.id AND s.user_id = $3
     LEFT JOIN case_access_requests car ON car.case_id = c.id AND car.user_id = $3
     WHERE ($1::uuid IS NULL OR c.organization_id = $1)
       AND ($2::text IS NULL OR c.status = $2)
     GROUP BY c.id, o.name, car.status
     ORDER BY o.name ASC, c.sort_order ASC, c.created_at ASC`,
    [orgFilter, statusFilter, user.id],
  );

  const byOrg = new Map<string, typeof result.rows>();
  for (const row of result.rows) {
    const list = byOrg.get(row.organization_id) ?? [];
    list.push(row);
    byOrg.set(row.organization_id, list);
  }

  const pathByCase = new Map<string, PathStatus>();
  if (isPlatformAdmin(user.role)) {
    for (const row of result.rows) pathByCase.set(row.id, "available");
  } else if (isOrgAdmin(user.role)) {
    const openIds = await openCaseIdsForOrg(user.organizationId!);
    for (const row of result.rows) pathByCase.set(row.id, openIds.has(row.id) ? "available" : "locked");
  } else {
    for (const [, rows] of byOrg) {
      const statuses = computeCasePathStatuses(
        rows.map((row) => ({
          id: row.id,
          deliverableCount: Number(row.deliverable_count),
          submittedCount: Number(row.submitted_count),
        })),
      );
      for (const [id, status] of statuses) pathByCase.set(id, status);
    }
  }

  return res.json({
    cases: result.rows.map((row) => ({
      ...row,
      sort_order: Number(row.sort_order),
      max_points: Number(row.max_points),
      earned_points: Number(row.earned_points),
      deliverable_count: Number(row.deliverable_count),
      accepted_count: Number(row.accepted_count),
      path_status: pathByCase.get(row.id) ?? "locked",
      access_status:
        isPlatformAdmin(user.role) || isOrgAdmin(user.role) ? "approved" : row.access_status,
    })),
  });
});

casesRouter.get("/:id", requireUuidParam("id"), async (req: AuthedRequest, res) => {
  const caseId = String(req.params.id);
  const caseRow = await getCaseForUser(caseId, req.user!);
  if (!caseRow) {
    await recordAuditEvent({
      req,
      action: "case.view",
      result: "denied",
      resourceType: "case",
      resourceId: caseId,
      details: { reason: "case_not_accessible" },
    });
    return res.status(404).json({ error: "Case not found" });
  }

  const pathStatus = await pathStatusForCase(
    req.user!,
    caseRow.id,
    caseRow.organization_id,
  );
  if (pathStatus === "locked") {
    await recordAuditEvent({
      req,
      action: "case.view",
      result: "denied",
      organizationId: caseRow.organization_id,
      resourceType: "case",
      resourceId: caseId,
      details: { reason: "case_locked_in_path" },
    });
    return res.status(403).json({
      error: isOrgAdmin(req.user!.role)
        ? "This case is not open for your team yet."
        : "This case is locked. Submit every deliverable on the previous case to unlock it.",
      pathStatus,
    });
  }

  if (!isPlatformAdmin(req.user!.role) && !isOrgAdmin(req.user!.role)) {
    const accessStatus = await getCaseAccessStatus(caseRow.id, req.user!.id);
    if (accessStatus !== "approved") {
      await recordAuditEvent({
        req,
        action: "case.view",
        result: "denied",
        organizationId: caseRow.organization_id,
        resourceType: "case",
        resourceId: caseId,
        details: { reason: "case_access_not_approved", accessStatus },
      });
      return res.status(403).json({
        error: "This case opens after DFIR approves your access request.",
        pathStatus,
        accessStatus,
      });
    }
  }

  const evidence = await query<{
    id: string;
    kind: string;
    label: string;
    external_url: string | null;
    original_name: string | null;
    size_bytes: number;
    sort_order: number;
  }>(
    `SELECT id, kind, label, external_url, original_name, size_bytes, sort_order
     FROM case_evidence WHERE case_id = $1 ORDER BY sort_order, created_at`,
    [caseRow.id],
  );

  const deliverables = await query<{
    id: string;
    title: string;
    instructions: string;
    max_size_mb: number;
    max_score: number;
    allowed_extensions: string;
    sort_order: number;
    submission_id: string | null;
    submission_status: string | null;
    score: number | null;
    reviewer_notes: string | null;
    reviewed_at: string | null;
  }>(
    `SELECT d.id, d.title, d.instructions, d.max_size_mb, d.max_score, d.allowed_extensions, d.sort_order,
            s.id AS submission_id, s.status AS submission_status, s.score,
            s.reviewer_notes, s.reviewed_at
     FROM deliverables d
     LEFT JOIN submissions s ON s.deliverable_id = d.id AND s.user_id = $2
     WHERE d.case_id = $1
     ORDER BY d.sort_order, d.created_at`,
    [caseRow.id, req.user!.id],
  );

  const progress = {
    maxPoints: deliverables.rows.reduce((sum, item) => sum + Number(item.max_score), 0),
    earnedPoints: deliverables.rows.reduce(
      (sum, item) =>
        sum + (item.submission_status === "accepted" && item.score != null ? Number(item.score) : 0),
      0,
    ),
    deliverableCount: deliverables.rows.length,
    acceptedCount: deliverables.rows.filter((item) => item.submission_status === "accepted").length,
  };

  return res.json({
    case: caseRow,
    pathStatus,
    evidence: evidence.rows.map((item) => ({
      ...item,
      size_bytes: Number(item.size_bytes),
    })),
    deliverables: deliverables.rows.map((item) => ({
      ...item,
      max_score: Number(item.max_score),
      score: item.score == null ? null : Number(item.score),
    })),
    progress,
  });
});

casesRouter.get("/:id/access", requireUuidParam("id"), async (req: AuthedRequest, res) => {
  const caseRow = await getCaseForUser(String(req.params.id), req.user!);
  if (!caseRow) return res.status(404).json({ error: "Case not found" });

  const pathStatus = await pathStatusForCase(req.user!, caseRow.id, caseRow.organization_id);
  const accessStatus = isPlatformAdmin(req.user!.role) || isOrgAdmin(req.user!.role)
    ? "approved"
    : await getCaseAccessStatus(caseRow.id, req.user!.id);
  return res.json({
    case: { id: caseRow.id, title: caseRow.title, summary: caseRow.summary },
    pathStatus,
    accessStatus,
  });
});

casesRouter.post(
  "/:id/access-request",
  requireUuidParam("id"),
  async (req: AuthedRequest, res) => {
  const user = req.user!;
  if (isPlatformAdmin(user.role) || isOrgAdmin(user.role)) {
    return res.status(400).json({ error: "Admins do not need to request case access" });
  }
  const caseRow = await getCaseForUser(String(req.params.id), user);
  if (!caseRow) return res.status(404).json({ error: "Case not found" });

  const pathStatus = await pathStatusForCase(user, caseRow.id, caseRow.organization_id);
  if (pathStatus === "locked") {
    return res.status(403).json({
      error: "This case is locked. Submit every deliverable on the previous case to unlock it.",
    });
  }

  const current = await getCaseAccessStatus(caseRow.id, user.id);
  if (current === "pending" || current === "approved") {
    return res.json({ accessStatus: current });
  }

  await query(
    `INSERT INTO case_access_requests (case_id, user_id, organization_id, status, requested_at)
     VALUES ($1, $2, $3, 'pending', NOW())
     ON CONFLICT (case_id, user_id) DO UPDATE
       SET status = 'pending', requested_at = NOW(), decided_by = NULL, decided_at = NULL`,
    [caseRow.id, user.id, caseRow.organization_id],
  );
  await recordAuditEvent({
    req,
    action: "case.access_requested",
    result: "success",
    organizationId: caseRow.organization_id,
    resourceType: "case",
    resourceId: caseRow.id,
  });
  return res.status(201).json({ accessStatus: "pending" });
  },
);

casesRouter.get(
  "/:caseId/evidence/:evidenceId/download",
  requireUuidParam("caseId"),
  requireUuidParam("evidenceId"),
  async (req: AuthedRequest, res) => {
  const caseId = String(req.params.caseId);
  const evidenceId = String(req.params.evidenceId);
  const caseRow = await getCaseForUser(caseId, req.user!);
  if (!caseRow) {
    await recordAuditEvent({
      req,
      action: "evidence.download",
      result: "denied",
      resourceType: "evidence",
      resourceId: evidenceId,
      details: { caseId, reason: "case_not_accessible" },
    });
    return res.status(404).json({ error: "Case not found" });
  }

  const pathStatus = await pathStatusForCase(
    req.user!,
    caseRow.id,
    caseRow.organization_id,
  );
  if (pathStatus === "locked") {
    return res.status(403).json({ error: "Case is locked until you finish the previous stage" });
  }
  if (
    !isPlatformAdmin(req.user!.role) &&
    !isOrgAdmin(req.user!.role) &&
    (await getCaseAccessStatus(caseRow.id, req.user!.id)) !== "approved"
  ) {
    await recordAuditEvent({
      req,
      action: "evidence.download",
      result: "denied",
      organizationId: caseRow.organization_id,
      resourceType: "evidence",
      resourceId: evidenceId,
      details: { caseId, reason: "case_access_not_approved" },
    });
    return res.status(403).json({ error: "This case opens after DFIR approves your access request." });
  }

  const evidence = await query<{
    kind: string;
    stored_name: string | null;
    original_name: string | null;
    external_url: string | null;
  }>(
    `SELECT kind, stored_name, original_name, external_url
     FROM case_evidence WHERE id = $1 AND case_id = $2`,
    [evidenceId, caseId],
  );
  const row = evidence.rows[0];
  if (!row) {
    await recordAuditEvent({
      req,
      action: "evidence.download",
      result: "failure",
      resourceType: "evidence",
      resourceId: evidenceId,
      details: { caseId, reason: "evidence_not_found" },
    });
    return res.status(404).json({ error: "Evidence not found" });
  }

  if (row.kind === "external_link" && row.external_url) {
    if (!/^https?:\/\//i.test(row.external_url)) {
      return res.status(400).json({ error: "Unsupported link type" });
    }
    await recordAuditEvent({
      req,
      action: "evidence.external_link_opened",
      result: "success",
      organizationId: caseRow.organization_id,
      resourceType: "evidence",
      resourceId: evidenceId,
      details: { caseId },
    });
    return res.redirect(row.external_url);
  }

  if (!row.stored_name || !row.original_name) {
    await recordAuditEvent({
      req,
      action: "evidence.download",
      result: "failure",
      organizationId: caseRow.organization_id,
      resourceType: "evidence",
      resourceId: evidenceId,
      details: { caseId, reason: "file_not_available" },
    });
    return res.status(404).json({ error: "File not available" });
  }

  const absolute = storedFilePath(
    evidenceDir(caseRow.organization_id, caseRow.id),
    row.stored_name,
  );
  if (!(await storedFileExists(absolute))) {
    await recordAuditEvent({
      req,
      action: "evidence.download",
      result: "failure",
      organizationId: caseRow.organization_id,
      resourceType: "evidence",
      resourceId: evidenceId,
      details: { caseId, reason: "missing_from_storage" },
    });
    return res.status(404).json({ error: MISSING_FILE_MESSAGE });
  }
  await recordAuditEvent({
    req,
    action: "evidence.download",
    result: "success",
    organizationId: caseRow.organization_id,
    resourceType: "evidence",
    resourceId: evidenceId,
    details: { caseId },
  });
  return res.download(absolute, row.original_name);
  },
);
