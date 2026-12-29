import { randomUUID } from "node:crypto";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { query } from "../db/pool.js";
import { recordAuditEvent } from "../lib/audit.js";
import { evaluateAwardsForUser } from "../lib/awards.js";
import { hashPassword } from "../lib/auth.js";
import { logger } from "../lib/logger.js";
import { uniqueCaseSlug } from "../lib/slug.js";
import {
  evidenceDir,
  maxUploadBytes,
  moveUploadedFile,
  removeCaseStorage,
  removeTemporaryUploads,
  MISSING_FILE_MESSAGE,
  storedFileExists,
  storedFilePath,
  submissionDir,
  tempUploadDir,
} from "../lib/storage.js";
import { passwordSchema } from "../lib/passwordPolicy.js";
import { type AuthedRequest, requireAuth, requirePlatformAdmin } from "../middleware/auth.js";
import { requireUuidParam } from "../middleware/validate.js";

export const adminRouter = Router();

adminRouter.use(requireAuth, requirePlatformAdmin);

const evidenceUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, tempUploadDir()),
    filename: (_req, file, cb) => {
      const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
      cb(null, `${randomUUID()}-${safe}`);
    },
  }),
  limits: { fileSize: maxUploadBytes() },
});

adminRouter.get("/organizations", async (_req, res) => {
  const result = await query(
    `SELECT id, name, slug FROM organizations
     ORDER BY CASE WHEN slug = 'platform' THEN 0 ELSE 1 END, name ASC`,
  );
  return res.json({ organizations: result.rows });
});

adminRouter.get("/audit-logs", async (req, res) => {
  const parsed = z
    .object({
      action: z.string().min(1).optional(),
      organizationId: z.string().uuid().optional(),
      limit: z.coerce.number().int().positive().max(200).default(50),
      offset: z.coerce.number().int().nonnegative().default(0),
    })
    .safeParse(req.query);

  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid audit log filters" });
  }

  const { action, organizationId, limit, offset } = parsed.data;
  const result = await query(
    `SELECT a.id, a.occurred_at, a.action, a.resource_type, a.resource_id,
            a.result, a.source_ip, a.request_id, a.details,
            a.actor_user_id, u.email AS actor_email,
            a.organization_id, o.name AS organization_name
     FROM audit_logs a
     LEFT JOIN users u ON u.id = a.actor_user_id
     LEFT JOIN organizations o ON o.id = a.organization_id
     WHERE ($1::text IS NULL OR a.action = $1)
       AND ($2::uuid IS NULL OR a.organization_id = $2)
     ORDER BY a.occurred_at DESC
     LIMIT $3 OFFSET $4`,
    [action ?? null, organizationId ?? null, limit, offset],
  );

  return res.json({ auditLogs: result.rows, limit, offset });
});

/** Cross-tenant progress view for DFIR staff */
adminRouter.get("/dashboard", async (_req, res) => {
  const PLATFORM_SLUG = "platform";

  const summary = await query<{
    org_count: string;
    client_org_count: string;
    analyst_count: string;
    staff_count: string;
    published_cases: string;
    pending_reviews: string;
    accepted_submissions: string;
  }>(
    `SELECT
       (SELECT COUNT(*)::text FROM organizations) AS org_count,
       (SELECT COUNT(*)::text FROM organizations WHERE slug <> $1) AS client_org_count,
       (SELECT COUNT(*)::text FROM users WHERE role IN ('analyst', 'org_admin')) AS analyst_count,
       (SELECT COUNT(*)::text FROM users u
          JOIN organizations o ON o.id = u.organization_id
         WHERE o.slug = $1 AND u.role = 'platform_admin') AS staff_count,
       (SELECT COUNT(*)::text FROM cases WHERE status = 'published') AS published_cases,
       (SELECT COUNT(*)::text FROM submissions WHERE status IN ('submitted', 'under_review')) AS pending_reviews,
       (SELECT COUNT(*)::text FROM submissions WHERE status = 'accepted') AS accepted_submissions`,
    [PLATFORM_SLUG],
  );

  const platformOrg = await query<{
    id: string;
    name: string;
    slug: string;
  }>(
    `SELECT id, name, slug FROM organizations WHERE slug = $1 LIMIT 1`,
    [PLATFORM_SLUG],
  );

  const orgs = await query<{
    id: string;
    name: string;
    slug: string;
    analyst_count: string;
    published_cases: string;
    draft_cases: string;
    deliverable_count: string;
    expected_submissions: string;
    submitted_count: string;
    accepted_count: string;
    revision_count: string;
    pending_count: string;
    total_score: string;
    users_submitted_count: string;
  }>(
    `SELECT
       o.id,
       o.name,
       o.slug,
       COUNT(DISTINCT u.id) FILTER (WHERE u.role IN ('analyst', 'org_admin'))::text AS analyst_count,
       COUNT(DISTINCT c.id) FILTER (WHERE c.status = 'published')::text AS published_cases,
       COUNT(DISTINCT c.id) FILTER (WHERE c.status = 'draft')::text AS draft_cases,
       COUNT(DISTINCT d.id) FILTER (WHERE c.status = 'published')::text AS deliverable_count,
       (
         COUNT(DISTINCT d.id) FILTER (WHERE c.status = 'published')
         * NULLIF(COUNT(DISTINCT u.id) FILTER (WHERE u.role IN ('analyst', 'org_admin')), 0)
       )::text AS expected_submissions,
       COUNT(DISTINCT s.id) FILTER (
         WHERE s.status IN ('submitted', 'under_review', 'accepted', 'revision_requested')
       )::text AS submitted_count,
       COUNT(DISTINCT s.id) FILTER (WHERE s.status = 'accepted')::text AS accepted_count,
       COUNT(DISTINCT s.id) FILTER (WHERE s.status = 'revision_requested')::text AS revision_count,
       COUNT(DISTINCT s.id) FILTER (WHERE s.status IN ('submitted', 'under_review'))::text AS pending_count,
       COALESCE(SUM(s.score) FILTER (WHERE s.status = 'accepted'), 0)::text AS total_score,
       COUNT(DISTINCT s.user_id) FILTER (
         WHERE s.status IN ('submitted', 'under_review', 'accepted', 'revision_requested')
           AND u.role IN ('analyst', 'org_admin')
       )::text AS users_submitted_count
     FROM organizations o
     LEFT JOIN users u ON u.organization_id = o.id
     LEFT JOIN cases c ON c.organization_id = o.id
     LEFT JOIN deliverables d ON d.case_id = c.id
     LEFT JOIN submissions s ON s.deliverable_id = d.id AND s.user_id = u.id
     WHERE o.slug <> $1
     GROUP BY o.id, o.name, o.slug
     ORDER BY o.name ASC`,
    [PLATFORM_SLUG],
  );

  const caseSubmitters = await query<{
    organization_id: string;
    case_id: string;
    case_title: string;
    users_submitted: string;
  }>(
    `SELECT
       c.organization_id,
       c.id AS case_id,
       c.title AS case_title,
       COUNT(DISTINCT s.user_id) FILTER (
         WHERE s.status IN ('submitted', 'under_review', 'accepted', 'revision_requested')
       )::text AS users_submitted
     FROM cases c
     JOIN organizations o ON o.id = c.organization_id
     LEFT JOIN deliverables d ON d.case_id = c.id
     LEFT JOIN submissions s ON s.deliverable_id = d.id
     LEFT JOIN users u ON u.id = s.user_id AND u.organization_id = c.organization_id
     WHERE o.slug <> $1 AND c.status = 'published'
     GROUP BY c.organization_id, c.id, c.title
     ORDER BY c.title ASC`,
    [PLATFORM_SLUG],
  );

  const casesByOrg = new Map<
    string,
    { id: string; title: string; usersSubmitted: number }[]
  >();
  for (const row of caseSubmitters.rows) {
    const list = casesByOrg.get(row.organization_id) ?? [];
    list.push({
      id: row.case_id,
      title: row.case_title,
      usersSubmitted: Number(row.users_submitted),
    });
    casesByOrg.set(row.organization_id, list);
  }

  const recent = await query<{
    id: string;
    status: string;
    score: number | null;
    submitted_at: string | null;
    analyst_name: string;
    deliverable_title: string;
    case_title: string;
    org_name: string;
  }>(
    `SELECT s.id, s.status, s.score, s.submitted_at,
            u.display_name AS analyst_name,
            d.title AS deliverable_title,
            c.title AS case_title,
            o.name AS org_name
     FROM submissions s
     JOIN users u ON u.id = s.user_id
     JOIN deliverables d ON d.id = s.deliverable_id
     JOIN cases c ON c.id = d.case_id
     JOIN organizations o ON o.id = c.organization_id
     WHERE s.status IN ('submitted', 'under_review', 'accepted', 'revision_requested')
     ORDER BY COALESCE(s.submitted_at, s.updated_at) DESC
     LIMIT 12`,
  );

  const clients = orgs.rows.map((row) => {
    const expected = Number(row.expected_submissions ?? 0);
    const accepted = Number(row.accepted_count);
    const analystCount = Number(row.analyst_count);
    const progressPercent =
      expected > 0 ? Math.min(100, Math.round((accepted / expected) * 100)) : 0;
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      analystCount,
      publishedCases: Number(row.published_cases),
      draftCases: Number(row.draft_cases),
      deliverableCount: Number(row.deliverable_count),
      expectedSubmissions: expected,
      submittedCount: Number(row.submitted_count),
      acceptedCount: accepted,
      revisionCount: Number(row.revision_count),
      pendingCount: Number(row.pending_count),
      totalScore: Number(row.total_score),
      progressPercent,
      usersSubmittedCount: Number(row.users_submitted_count),
      cases: (casesByOrg.get(row.id) ?? []).map((caseRow) => ({
        ...caseRow,
        analystCount,
      })),
    };
  });

  const s = summary.rows[0];
  const platformRow = platformOrg.rows[0];

  return res.json({
    summary: {
      organizationCount: Number(s?.client_org_count ?? 0),
      analystCount: Number(s?.analyst_count ?? 0),
      publishedCases: Number(s?.published_cases ?? 0),
      pendingReviews: Number(s?.pending_reviews ?? 0),
      acceptedSubmissions: Number(s?.accepted_submissions ?? 0),
    },
    platform: platformRow
      ? {
          id: platformRow.id,
          name: platformRow.name,
          slug: platformRow.slug,
          staffCount: Number(s?.staff_count ?? 0),
          pendingReviews: Number(s?.pending_reviews ?? 0),
          acceptedSubmissions: Number(s?.accepted_submissions ?? 0),
          publishedCases: Number(s?.published_cases ?? 0),
          clientOrganizationCount: Number(s?.client_org_count ?? 0),
        }
      : null,
    clients,
    recentActivity: recent.rows,
  });
});

adminRouter.get("/user-activity", async (req, res) => {
  const PLATFORM_SLUG = "platform";
  const parsed = z
    .object({
      organizationId: z.string().uuid().optional(),
    })
    .safeParse(req.query);

  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid query" });
  }

  const organizationId = parsed.data.organizationId ?? null;

  const organizations = await query<{ id: string; name: string; slug: string }>(
    `SELECT id, name, slug FROM organizations
     WHERE slug <> $1
     ORDER BY name ASC`,
    [PLATFORM_SLUG],
  );

  const users = await query<{
    id: string;
    email: string;
    display_name: string;
    role: string;
    organization_id: string;
    org_name: string;
    created_at: string;
    total_score: number;
    accepted_count: number;
    pending_count: number;
    revision_count: number;
    submitted_count: number;
    ticket_count: number;
    open_ticket_count: number;
    last_activity_at: string | null;
  }>(
    `SELECT
       u.id,
       u.email,
       u.display_name,
       u.role,
       u.organization_id,
       o.name AS org_name,
       u.created_at,
       COALESCE(SUM(s.score) FILTER (WHERE s.status = 'accepted'), 0)::int AS total_score,
       COUNT(s.id) FILTER (WHERE s.status = 'accepted')::int AS accepted_count,
       COUNT(s.id) FILTER (WHERE s.status IN ('submitted', 'under_review'))::int AS pending_count,
       COUNT(s.id) FILTER (WHERE s.status = 'revision_requested')::int AS revision_count,
       COUNT(s.id) FILTER (
         WHERE s.status IN ('submitted', 'under_review', 'accepted', 'revision_requested')
       )::int AS submitted_count,
       COUNT(DISTINCT t.id)::int AS ticket_count,
       COUNT(DISTINCT t.id) FILTER (WHERE t.status IN ('open', 'in_progress'))::int AS open_ticket_count,
       MAX(
         GREATEST(
           s.submitted_at,
           s.updated_at,
           t.updated_at,
           t.created_at,
           u.created_at
         )
       ) AS last_activity_at
     FROM users u
     JOIN organizations o ON o.id = u.organization_id
     LEFT JOIN submissions s ON s.user_id = u.id
     LEFT JOIN tickets t ON t.created_by = u.id
     WHERE o.slug <> $1
       AND u.role IN ('analyst', 'org_admin')
       AND ($2::uuid IS NULL OR u.organization_id = $2)
     GROUP BY u.id, u.email, u.display_name, u.role, u.organization_id, o.name, u.created_at
     ORDER BY o.name ASC, u.display_name ASC`,
    [PLATFORM_SLUG, organizationId],
  );

  const userIds = users.rows.map((row) => row.id);
  const submissionRows =
    userIds.length === 0
      ? []
      : (
          await query<{
            id: string;
            user_id: string;
            status: string;
            score: number | null;
            submitted_at: string | null;
            case_title: string;
            deliverable_title: string;
          }>(
            `SELECT s.id, s.user_id, s.status, s.score, s.submitted_at,
                    c.title AS case_title,
                    d.title AS deliverable_title
             FROM submissions s
             JOIN deliverables d ON d.id = s.deliverable_id
             JOIN cases c ON c.id = d.case_id
             WHERE s.user_id = ANY($1::uuid[])
               AND s.status IN ('submitted', 'under_review', 'accepted', 'revision_requested')
             ORDER BY COALESCE(s.submitted_at, s.updated_at) DESC`,
            [userIds],
          )
        ).rows;

  const submissionsByUser = new Map<string, typeof submissionRows>();
  for (const row of submissionRows) {
    const list = submissionsByUser.get(row.user_id) ?? [];
    if (list.length < 5) {
      list.push(row);
      submissionsByUser.set(row.user_id, list);
    }
  }

  return res.json({
    organizations: organizations.rows,
    users: users.rows.map((row) => ({
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      role: row.role,
      organizationId: row.organization_id,
      orgName: row.org_name,
      createdAt: row.created_at,
      totalScore: row.total_score,
      acceptedCount: row.accepted_count,
      pendingCount: row.pending_count,
      revisionCount: row.revision_count,
      submittedCount: row.submitted_count,
      ticketCount: row.ticket_count,
      openTicketCount: row.open_ticket_count,
      lastActivityAt: row.last_activity_at,
      recentSubmissions: (submissionsByUser.get(row.id) ?? []).map((s) => ({
        id: s.id,
        status: s.status,
        score: s.score,
        submittedAt: s.submitted_at,
        caseTitle: s.case_title,
        deliverableTitle: s.deliverable_title,
      })),
    })),
  });
});

adminRouter.get("/cases", async (_req, res) => {
  const result = await query(
    `SELECT c.id, c.title, c.slug, c.summary, c.body_md, c.status, c.due_at,
            c.organization_id, o.name AS org_name,
            c.published_at, c.created_at, c.updated_at
     FROM cases c
     JOIN organizations o ON o.id = c.organization_id
     ORDER BY c.created_at DESC`,
  );
  return res.json({ cases: result.rows });
});

adminRouter.post("/cases", async (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      organizationId: z.string().uuid(),
      title: z.string().min(3),
      slug: z.string().min(3).regex(/^[a-z0-9-]+$/).optional(),
      summary: z.string().optional(),
      bodyMd: z.string().default(""),
      dueAt: z.string().datetime().optional(),
      deliverables: z
        .array(
          z.object({
            title: z.string().min(3),
            instructions: z.string().default(""),
            maxSizeMb: z.number().int().positive().default(100),
            maxScore: z.number().int().nonnegative().max(10_000).default(100),
            allowedExtensions: z.string().default("pdf,doc,docx,zip,txt,csv"),
            sortOrder: z.number().int().nonnegative().default(0),
          }),
        )
        .default([]),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid case payload", details: parsed.error.flatten() });
  }

  const data = parsed.data;
  const slug =
    data.slug ??
    (await uniqueCaseSlug(data.organizationId, data.title, async (organizationId, candidate) => {
      const hit = await query<{ id: string }>(
        `SELECT id FROM cases WHERE organization_id = $1 AND slug = $2 LIMIT 1`,
        [organizationId, candidate],
      );
      return Boolean(hit.rows[0]);
    }));

  try {
    const nextSort = await query<{ next: string }>(
      `SELECT COALESCE(MAX(sort_order), 0) + 1 AS next
       FROM cases WHERE organization_id = $1`,
      [data.organizationId],
    );
    const inserted = await query<{ id: string }>(
      `INSERT INTO cases (organization_id, title, slug, summary, body_md, status, due_at, created_by, sort_order)
       VALUES ($1, $2, $3, $4, $5, 'draft', $6, $7, $8)
       RETURNING id`,
      [
        data.organizationId,
        data.title,
        slug,
        data.summary ?? null,
        data.bodyMd,
        data.dueAt ?? null,
        req.user!.id,
        Number(nextSort.rows[0]?.next ?? 1),
      ],
    );

    const caseId = inserted.rows[0].id;

    for (const [index, d] of data.deliverables.entries()) {
      await query(
        `INSERT INTO deliverables (case_id, title, instructions, max_size_mb, max_score, allowed_extensions, sort_order)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          caseId,
          d.title,
          d.instructions,
          d.maxSizeMb,
          d.maxScore,
          d.allowedExtensions,
          d.sortOrder || index + 1,
        ],
      );
    }

    await recordAuditEvent({
      req,
      action: "case.created",
      result: "success",
      organizationId: data.organizationId,
      resourceType: "case",
      resourceId: caseId,
      details: { title: data.title, slug, deliverableCount: data.deliverables.length },
    });
    return res.status(201).json({ id: caseId, slug });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to create case";
    if (message.includes("unique") || message.includes("cases_organization_id_slug")) {
      return res.status(409).json({ error: "A case with this slug already exists for the organization" });
    }
    return res.status(500).json({ error: "Failed to create case" });
  }
});

adminRouter.patch("/cases/:id", requireUuidParam("id"), async (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      title: z.string().min(3).optional(),
      slug: z.string().min(3).regex(/^[a-z0-9-]+$/).optional(),
      summary: z.string().optional(),
      bodyMd: z.string().optional(),
      status: z.enum(["draft", "published", "closed"]).optional(),
      dueAt: z.string().datetime().nullable().optional(),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid update payload" });
  }

  const fields = parsed.data;

  let result;
  try {
    result = await query(
      `UPDATE cases SET
         title = COALESCE($1, title),
         slug = COALESCE($2, slug),
         summary = COALESCE($3, summary),
         body_md = COALESCE($4, body_md),
         status = COALESCE($5, status),
         due_at = CASE WHEN $6::boolean THEN $7::timestamptz ELSE due_at END,
         published_at = CASE
           WHEN $5 = 'published' AND published_at IS NULL THEN NOW()
           ELSE published_at
         END,
         updated_at = NOW()
       WHERE id = $8
       RETURNING id, title, slug, summary, body_md, status, due_at, organization_id`,
      [
        fields.title ?? null,
        fields.slug ?? null,
        fields.summary ?? null,
        fields.bodyMd ?? null,
        fields.status ?? null,
        fields.dueAt !== undefined,
        fields.dueAt ?? null,
        req.params.id,
      ],
    );
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      return res.status(409).json({ error: "A case with this slug already exists for the organization" });
    }
    throw error;
  }

  if (!result.rows[0]) {
    return res.status(404).json({ error: "Case not found" });
  }
  const updatedCase = result.rows[0] as { organization_id: string; status: string };
  await recordAuditEvent({
    req,
    action: fields.status === "published" ? "case.published" : "case.updated",
    result: "success",
    organizationId: updatedCase.organization_id,
    resourceType: "case",
    resourceId: String(req.params.id),
    details: { changedFields: Object.keys(fields), status: updatedCase.status },
  });
  return res.json({ case: result.rows[0] });
});

adminRouter.delete(
  "/cases/:id",
  requireUuidParam("id"),
  async (req: AuthedRequest, res) => {
    const existing = await query<{
      id: string;
      organization_id: string;
      title: string;
      status: string;
    }>(
      `SELECT id, organization_id, title, status
       FROM cases
       WHERE id = $1`,
      [req.params.id],
    );

    const caseRow = existing.rows[0];
    if (!caseRow) {
      return res.status(404).json({ error: "Case not found" });
    }
    if (caseRow.status === "published") {
      return res.status(409).json({ error: "Close the published case before deleting it" });
    }

    await query(`DELETE FROM cases WHERE id = $1`, [caseRow.id]);
    let storageCleanupSucceeded = true;
    try {
      await removeCaseStorage(caseRow.organization_id, caseRow.id);
    } catch (error) {
      storageCleanupSucceeded = false;
      logger.error("case_storage_cleanup_failed", {
        caseId: caseRow.id,
        organizationId: caseRow.organization_id,
        error,
      });
    }
    await recordAuditEvent({
      req,
      action: "case.deleted",
      result: "success",
      organizationId: caseRow.organization_id,
      resourceType: "case",
      resourceId: caseRow.id,
      details: {
        title: caseRow.title,
        previousStatus: caseRow.status,
        storageCleanupSucceeded,
      },
    });

    return res.status(204).send();
  },
);

adminRouter.post(
  "/cases/:id/evidence/link",
  requireUuidParam("id"),
  async (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      label: z.string().min(1),
      externalUrl: z
        .string()
        .url()
        .refine((value) => /^https?:\/\//i.test(value), "Only http(s) links are allowed"),
      sortOrder: z.number().int().nonnegative().default(0),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid evidence link payload" });
  }

  const caseRow = await query<{ id: string; organization_id: string }>(
    `SELECT id, organization_id FROM cases WHERE id = $1`,
    [req.params.id],
  );
  if (!caseRow.rows[0]) {
    return res.status(404).json({ error: "Case not found" });
  }

  const inserted = await query<{ id: string }>(
    `INSERT INTO case_evidence (case_id, kind, label, external_url, sort_order)
     VALUES ($1, 'external_link', $2, $3, $4)
     RETURNING id`,
    [req.params.id, parsed.data.label, parsed.data.externalUrl, parsed.data.sortOrder],
  );
  const evidenceId = inserted.rows[0].id;
  await recordAuditEvent({
    req,
    action: "evidence.external_link_added",
    result: "success",
    organizationId: caseRow.rows[0].organization_id,
    resourceType: "evidence",
    resourceId: evidenceId,
    details: { caseId: String(req.params.id), label: parsed.data.label },
  });
  return res.status(201).json({ id: evidenceId });
  },
);

adminRouter.post(
  "/cases/:id/evidence",
  requireUuidParam("id"),
  evidenceUpload.single("file"),
  async (req: AuthedRequest, res) => {
  if (!req.file) {
    return res.status(400).json({ error: "file is required" });
  }

  const caseRow = await query<{ id: string; organization_id: string }>(
    `SELECT id, organization_id FROM cases WHERE id = $1`,
    [req.params.id],
  );
  if (!caseRow.rows[0]) {
    await removeTemporaryUploads([req.file]);
    return res.status(404).json({ error: "Case not found" });
  }

  const label = (req.body.label as string) || req.file.originalname;
  const sortOrder = Number(req.body.sortOrder ?? 0);
  const destDir = evidenceDir(caseRow.rows[0].organization_id, caseRow.rows[0].id);
  const destName = req.file.filename;
  await moveUploadedFile(req.file.path, storedFilePath(destDir, destName));

  const inserted = await query<{ id: string }>(
    `INSERT INTO case_evidence (case_id, kind, label, stored_name, original_name, mime_type, size_bytes, sort_order)
     VALUES ($1, 'upload', $2, $3, $4, $5, $6, $7)
     RETURNING id`,
    [
      req.params.id,
      label,
      destName,
      req.file.originalname,
      req.file.mimetype,
      req.file.size,
      sortOrder,
    ],
  );

  const evidenceId = inserted.rows[0].id;
  await recordAuditEvent({
    req,
    action: "evidence.uploaded",
    result: "success",
    organizationId: caseRow.rows[0].organization_id,
    resourceType: "evidence",
    resourceId: evidenceId,
    details: {
      caseId: String(req.params.id),
      originalName: req.file.originalname,
      sizeBytes: req.file.size,
    },
  });
  return res.status(201).json({ id: evidenceId });
  },
);

adminRouter.post(
  "/cases/:id/deliverables",
  requireUuidParam("id"),
  async (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      title: z.string().min(3),
      instructions: z.string().default(""),
      maxSizeMb: z.number().int().positive().default(100),
      maxScore: z.number().int().nonnegative().max(10_000).default(100),
      allowedExtensions: z.string().default("pdf,doc,docx,zip,txt,csv"),
      sortOrder: z.number().int().nonnegative().default(0),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid deliverable payload" });
  }

  const caseRow = await query<{ id: string; organization_id: string }>(
    `SELECT id, organization_id FROM cases WHERE id = $1`,
    [req.params.id],
  );
  if (!caseRow.rows[0]) {
    return res.status(404).json({ error: "Case not found" });
  }

  const d = parsed.data;
  const inserted = await query<{ id: string }>(
    `INSERT INTO deliverables (case_id, title, instructions, max_size_mb, max_score, allowed_extensions, sort_order)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id`,
    [req.params.id, d.title, d.instructions, d.maxSizeMb, d.maxScore, d.allowedExtensions, d.sortOrder],
  );

  const deliverableId = inserted.rows[0].id;
  await recordAuditEvent({
    req,
    action: "deliverable.created",
    result: "success",
    organizationId: caseRow.rows[0].organization_id,
    resourceType: "deliverable",
    resourceId: deliverableId,
    details: { caseId: String(req.params.id), title: d.title },
  });
  return res.status(201).json({ id: deliverableId });
  },
);

adminRouter.get("/review-cases", async (req, res) => {
  const orgSlug = typeof req.query.orgSlug === "string" ? req.query.orgSlug.trim() : null;
  if (!orgSlug) {
    return res.status(400).json({ error: "orgSlug is required" });
  }

  const result = await query<{
    id: string;
    title: string;
    slug: string;
    sort_order: number;
    trainee_count: string;
    deliverable_count: string;
    accepted_pairs: string;
    pending_count: string;
  }>(
    `SELECT c.id, c.title, c.slug, c.sort_order,
            (
              SELECT COUNT(*)::text FROM users u
              WHERE u.organization_id = c.organization_id
                AND u.role IN ('analyst', 'org_admin')
            ) AS trainee_count,
            (
              SELECT COUNT(*)::text FROM deliverables d WHERE d.case_id = c.id
            ) AS deliverable_count,
            (
              SELECT COUNT(*)::text
              FROM deliverables d
              JOIN submissions s ON s.deliverable_id = d.id AND s.status = 'accepted'
              JOIN users u ON u.id = s.user_id
                AND u.organization_id = c.organization_id
                AND u.role IN ('analyst', 'org_admin')
              WHERE d.case_id = c.id
            ) AS accepted_pairs,
            (
              SELECT COUNT(*)::text
              FROM deliverables d
              JOIN submissions s ON s.deliverable_id = d.id
                AND s.status IN ('submitted', 'under_review')
              WHERE d.case_id = c.id
            ) AS pending_count
     FROM cases c
     JOIN organizations o ON o.id = c.organization_id
     WHERE c.status = 'published' AND o.slug = $1
     ORDER BY c.sort_order ASC, c.created_at ASC`,
    [orgSlug],
  );

  const cases = result.rows
    .map((row) => {
      const traineeCount = Number(row.trainee_count);
      const deliverableCount = Number(row.deliverable_count);
      const acceptedPairs = Number(row.accepted_pairs);
      const pendingCount = Number(row.pending_count);
      const expectedPairs = traineeCount * deliverableCount;
      const fullyReviewed =
        deliverableCount > 0 && traineeCount > 0 && acceptedPairs >= expectedPairs;

      return {
        id: row.id,
        title: row.title,
        slug: row.slug,
        sortOrder: Number(row.sort_order),
        traineeCount,
        deliverableCount,
        acceptedPairs,
        pendingCount,
        expectedPairs,
        fullyReviewed,
      };
    })
    .filter((row) => row.deliverableCount > 0 && !row.fullyReviewed);

  return res.json({ cases });
});

adminRouter.get("/submissions", async (req, res) => {
  const status = typeof req.query.status === "string" ? req.query.status : null;
  const orgSlug = typeof req.query.orgSlug === "string" ? req.query.orgSlug.trim() : null;
  const organizationIdRaw =
    typeof req.query.organizationId === "string" ? req.query.organizationId.trim() : null;
  const organizationIdParsed = organizationIdRaw
    ? z.string().uuid().safeParse(organizationIdRaw)
    : null;
  if (organizationIdRaw && !organizationIdParsed?.success) {
    return res.status(400).json({ error: "Invalid organizationId" });
  }
  const organizationId = organizationIdParsed?.success ? organizationIdParsed.data : null;
  const caseIdRaw = typeof req.query.caseId === "string" ? req.query.caseId.trim() : null;
  const caseIdParsed = caseIdRaw ? z.string().uuid().safeParse(caseIdRaw) : null;
  if (caseIdRaw && !caseIdParsed?.success) {
    return res.status(400).json({ error: "Invalid caseId" });
  }
  const caseId = caseIdParsed?.success ? caseIdParsed.data : null;

  const result = await query<{
    id: string;
    status: string;
    score: number | null;
    submitted_at: string | null;
    reviewer_notes: string | null;
    analyst_name: string;
    analyst_email: string;
    deliverable_title: string;
    max_score: number;
    case_id: string;
    case_title: string;
    organization_id: string;
    org_name: string;
    org_slug: string;
    files: Array<{
      id: string;
      originalName: string;
      sizeBytes: number;
      mimeType: string | null;
    }> | null;
  }>(
    `SELECT s.id, s.status, s.score, s.submitted_at, s.reviewer_notes,
            u.display_name AS analyst_name, u.email AS analyst_email,
            d.title AS deliverable_title, d.max_score,
            c.id AS case_id, c.title AS case_title,
            o.id AS organization_id, o.name AS org_name, o.slug AS org_slug,
            COALESCE(
              (
                SELECT json_agg(
                  json_build_object(
                    'id', f.id,
                    'originalName', f.original_name,
                    'sizeBytes', f.size_bytes,
                    'mimeType', f.mime_type
                  )
                  ORDER BY f.created_at
                )
                FROM submission_files f
                WHERE f.submission_id = s.id
              ),
              '[]'::json
            ) AS files
     FROM submissions s
     JOIN users u ON u.id = s.user_id
     JOIN deliverables d ON d.id = s.deliverable_id
     JOIN cases c ON c.id = d.case_id
     JOIN organizations o ON o.id = c.organization_id
     WHERE ($1::text IS NULL OR s.status = $1)
       AND ($2::text IS NULL OR o.slug = $2)
       AND ($3::uuid IS NULL OR o.id = $3::uuid)
       AND ($4::uuid IS NULL OR c.id = $4::uuid)
       AND s.status <> 'draft'
     ORDER BY s.submitted_at DESC NULLS LAST`,
    [status, orgSlug, organizationId, caseId],
  );
  return res.json({
    submissions: result.rows.map((row) => ({
      id: row.id,
      status: row.status,
      score: row.score == null ? null : Number(row.score),
      submitted_at: row.submitted_at,
      reviewer_notes: row.reviewer_notes,
      analyst_name: row.analyst_name,
      analyst_email: row.analyst_email,
      deliverable_title: row.deliverable_title,
      max_score: Number(row.max_score),
      case_id: row.case_id,
      case_title: row.case_title,
      organization_id: row.organization_id,
      org_name: row.org_name,
      org_slug: row.org_slug,
      files: row.files ?? [],
    })),
  });
});

adminRouter.get(
  "/submissions/:id/files/:fileId/download",
  requireUuidParam("id"),
  requireUuidParam("fileId"),
  async (req: AuthedRequest, res) => {
    const submissionId = String(req.params.id);
    const fileId = String(req.params.fileId);

    const result = await query<{
      id: string;
      original_name: string;
      stored_name: string;
      organization_id: string;
      case_id: string;
    }>(
      `SELECT f.id, f.original_name, f.stored_name,
              c.organization_id, c.id AS case_id
       FROM submission_files f
       JOIN submissions s ON s.id = f.submission_id
       JOIN deliverables d ON d.id = s.deliverable_id
       JOIN cases c ON c.id = d.case_id
       WHERE f.id = $1 AND s.id = $2`,
      [fileId, submissionId],
    );

    const row = result.rows[0];
    if (!row) {
      await recordAuditEvent({
        req,
        action: "submission_file.download",
        result: "failure",
        resourceType: "submission_file",
        resourceId: fileId,
        details: { submissionId, reason: "not_found" },
      });
      return res.status(404).json({ error: "File not found" });
    }

    const absolute = storedFilePath(
      submissionDir(row.organization_id, row.case_id, submissionId),
      row.stored_name,
    );

    if (!(await storedFileExists(absolute))) {
      await recordAuditEvent({
        req,
        action: "submission_file.download",
        result: "failure",
        organizationId: row.organization_id,
        resourceType: "submission_file",
        resourceId: fileId,
        details: { submissionId, reason: "missing_from_storage" },
      });
      return res.status(404).json({ error: MISSING_FILE_MESSAGE });
    }

    await recordAuditEvent({
      req,
      action: "submission_file.download",
      result: "success",
      organizationId: row.organization_id,
      resourceType: "submission_file",
      resourceId: fileId,
      details: { submissionId },
    });
    return res.download(absolute, row.original_name);
  },
);

adminRouter.patch(
  "/submissions/:id",
  requireUuidParam("id"),
  async (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      status: z.enum(["under_review", "accepted", "revision_requested"]),
      reviewerNotes: z.string().optional(),
      score: z.number().int().nonnegative().optional(),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid review payload" });
  }

  const { status, reviewerNotes, score } = parsed.data;

  const existing = await query<{
    id: string;
    user_id: string;
    max_score: number;
    organization_id: string;
  }>(
    `SELECT s.id, s.user_id, d.max_score, c.organization_id
     FROM submissions s
     JOIN deliverables d ON d.id = s.deliverable_id
     JOIN cases c ON c.id = d.case_id
     WHERE s.id = $1`,
    [req.params.id],
  );
  if (!existing.rows[0]) {
    return res.status(404).json({ error: "Submission not found" });
  }

  if (status === "accepted" && score == null) {
    return res.status(400).json({ error: "Score is required when accepting a submission" });
  }
  if (score != null && score > Number(existing.rows[0].max_score)) {
    return res.status(400).json({
      error: `Score cannot exceed max points (${existing.rows[0].max_score})`,
    });
  }

  const awardedScore = status === "accepted" ? score ?? null : status === "revision_requested" ? null : score ?? null;

  const result = await query(
    `UPDATE submissions SET
       status = $1,
       reviewer_notes = COALESCE($2, reviewer_notes),
       score = $3,
       reviewed_at = NOW(),
       updated_at = NOW()
     WHERE id = $4
     RETURNING id, status, score`,
    [status, reviewerNotes ?? null, awardedScore, req.params.id],
  );

  const reviewed = result.rows[0] as {
    id: string;
    status: string;
    score: number | null;
  };

  let newAwards: string[] = [];
  if (status === "accepted") {
    newAwards = await evaluateAwardsForUser({
      userId: existing.rows[0].user_id,
      organizationId: existing.rows[0].organization_id,
      lastAcceptedScore: awardedScore,
      lastMaxScore: Number(existing.rows[0].max_score),
    });
  }

  await recordAuditEvent({
    req,
    action: "submission.reviewed",
    result: "success",
    organizationId: existing.rows[0].organization_id,
    resourceType: "submission",
    resourceId: reviewed.id,
    details: { status: reviewed.status, score: reviewed.score, newAwards },
  });
  return res.json({ submission: reviewed, newAwards });
  },
);

adminRouter.get("/users", async (req, res) => {
  const parsed = z
    .object({
      organizationId: z.string().uuid().optional(),
    })
    .safeParse(req.query);

  if (!parsed.success) {
    return res.status(400).json({ error: "Invalid query" });
  }

  const result = await query<{
    id: string;
    email: string;
    display_name: string;
    role: string;
    organization_id: string;
    org_name: string;
    created_at: string;
  }>(
    `SELECT u.id, u.email, u.display_name, u.role, u.organization_id, o.name AS org_name, u.created_at
     FROM users u
     JOIN organizations o ON o.id = u.organization_id
     WHERE ($1::uuid IS NULL OR u.organization_id = $1)
     ORDER BY o.name ASC, u.display_name ASC`,
    [parsed.data.organizationId ?? null],
  );

  return res.json({ users: result.rows });
});

adminRouter.post("/users", async (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      email: z.string().email(),
      password: passwordSchema,
      displayName: z.string().min(2),
      organizationId: z.string().uuid(),
      role: z.enum(["platform_admin", "org_admin", "analyst"]).default("analyst"),
      mustChangePassword: z.boolean().default(false),
      phone: z
        .string()
        .trim()
        .regex(/^\+[1-9]\d{7,14}$/, "Phone must be in international format, like +9665XXXXXXXX")
        .optional(),
      mfaChannel: z.enum(["email", "sms"]).default("email"),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    return res.status(400).json({
      error: "Invalid user. The temporary password needs at least 12 characters with letters and numbers.",
    });
  }

  const org = await query<{ id: string; name: string }>(
    `SELECT id, name FROM organizations WHERE id = $1`,
    [parsed.data.organizationId],
  );
  if (!org.rows[0]) {
    return res.status(400).json({ error: "Organization not found" });
  }

  const passwordHash = await hashPassword(parsed.data.password);
  try {
    const inserted = await query<{
      id: string;
      email: string;
      display_name: string;
      role: string;
      organization_id: string;
    }>(
      `INSERT INTO users (organization_id, email, password_hash, display_name, role, must_change_password, phone, mfa_channel)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, email, display_name, role, organization_id`,
      [
        parsed.data.organizationId,
        parsed.data.email.toLowerCase(),
        passwordHash,
        parsed.data.displayName,
        parsed.data.role,
        parsed.data.mustChangePassword,
        parsed.data.phone ?? null,
        parsed.data.phone ? parsed.data.mfaChannel : "email",
      ],
    );
    const created = inserted.rows[0];
    await recordAuditEvent({
      req,
      action: "user.created",
      result: "success",
      organizationId: parsed.data.organizationId,
      resourceType: "user",
      resourceId: created.id,
      details: {
        email: created.email,
        role: created.role,
        mustChangePassword: parsed.data.mustChangePassword,
      },
    });
    return res.status(201).json({
      id: created.id,
      email: created.email,
      displayName: created.display_name,
      role: created.role,
      organizationId: created.organization_id,
      orgName: org.rows[0].name,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Failed to create user";
    if (message.includes("unique") || message.includes("users_email_key")) {
      return res.status(409).json({ error: "Email already exists" });
    }
    return res.status(500).json({ error: "Failed to create user" });
  }
});

adminRouter.delete(
  "/users/:id",
  requireUuidParam("id"),
  async (req: AuthedRequest, res) => {
    const targetId = req.params.id;

    if (targetId === req.user!.id) {
      return res.status(400).json({ error: "You cannot remove your own login" });
    }

    const existing = await query<{
      id: string;
      email: string;
      display_name: string;
      role: string;
      organization_id: string;
    }>(
      `SELECT id, email, display_name, role, organization_id
       FROM users
       WHERE id = $1`,
      [targetId],
    );

    const target = existing.rows[0];
    if (!target) {
      return res.status(404).json({ error: "User not found" });
    }

    if (target.role === "platform_admin") {
      const remainingAdmins = await query<{ count: string }>(
        `SELECT COUNT(*)::text AS count
         FROM users
         WHERE role = 'platform_admin' AND id <> $1`,
        [targetId],
      );
      if (Number(remainingAdmins.rows[0]?.count ?? 0) < 1) {
        return res.status(409).json({
          error: "Cannot remove the last platform admin",
        });
      }
    }

    // tickets.created_by is ON DELETE RESTRICT — keep ticket history under the acting admin.
    const ticketMove = await query<{ count: string }>(
      `WITH moved AS (
         UPDATE tickets
         SET created_by = $1, updated_at = NOW()
         WHERE created_by = $2
         RETURNING id
       )
       SELECT COUNT(*)::text AS count FROM moved`,
      [req.user!.id, targetId],
    );

    await query(`DELETE FROM users WHERE id = $1`, [targetId]);

    await recordAuditEvent({
      req,
      action: "user.deleted",
      result: "success",
      organizationId: target.organization_id,
      resourceType: "user",
      resourceId: target.id,
      details: {
        email: target.email,
        displayName: target.display_name,
        role: target.role,
        ticketsReassigned: Number(ticketMove.rows[0]?.count ?? 0),
      },
    });

    return res.status(204).send();
  },
);

adminRouter.get("/access-requests", async (req, res) => {
  const status = z
    .enum(["pending", "approved", "denied", "all"])
    .catch("pending")
    .parse(req.query.status ?? "pending");

  const result = await query<{
    id: string;
    status: string;
    requested_at: string;
    decided_at: string | null;
    case_id: string;
    case_title: string;
    case_sort_order: number;
    organization_name: string;
    user_email: string;
    user_display_name: string;
    decided_by_name: string | null;
  }>(
    `SELECT r.id, r.status, r.requested_at, r.decided_at,
            c.id AS case_id, c.title AS case_title, c.sort_order AS case_sort_order,
            o.name AS organization_name,
            u.email AS user_email, u.display_name AS user_display_name,
            dec.display_name AS decided_by_name
     FROM case_access_requests r
     JOIN cases c ON c.id = r.case_id
     JOIN organizations o ON o.id = r.organization_id
     JOIN users u ON u.id = r.user_id
     LEFT JOIN users dec ON dec.id = r.decided_by
     WHERE ($1::text = 'all' OR r.status = $1)
     ORDER BY r.requested_at DESC
     LIMIT 200`,
    [status],
  );

  return res.json({
    requests: result.rows.map((row) => ({
      id: row.id,
      status: row.status,
      requestedAt: row.requested_at,
      decidedAt: row.decided_at,
      decidedByName: row.decided_by_name,
      caseId: row.case_id,
      caseTitle: row.case_title,
      organizationName: row.organization_name,
      userEmail: row.user_email,
      userDisplayName: row.user_display_name,
    })),
  });
});

adminRouter.patch(
  "/access-requests/:id",
  requireUuidParam("id"),
  async (req: AuthedRequest, res) => {
  const parsed = z.object({ status: z.enum(["approved", "denied"]) }).safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Status must be approved or denied" });
  }

  const updated = await query<{ id: string; organization_id: string; case_id: string; user_id: string }>(
    `UPDATE case_access_requests
     SET status = $2, decided_by = $3, decided_at = NOW()
     WHERE id = $1
     RETURNING id, organization_id, case_id, user_id`,
    [req.params.id, parsed.data.status, req.user!.id],
  );
  const row = updated.rows[0];
  if (!row) return res.status(404).json({ error: "Access request not found" });

  await recordAuditEvent({
    req,
    action: `case.access_${parsed.data.status}`,
    result: "success",
    organizationId: row.organization_id,
    resourceType: "case_access_request",
    resourceId: row.id,
    details: { caseId: row.case_id, userId: row.user_id },
  });
  return res.json({ request: { id: row.id, status: parsed.data.status } });
  },
);
