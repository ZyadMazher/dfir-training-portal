import { randomUUID } from "node:crypto";
import { Router } from "express";
import multer from "multer";
import { query } from "../db/pool.js";
import { recordAuditEvent } from "../lib/audit.js";
import { isOrgAdmin, isPlatformAdmin } from "../lib/auth.js";
import { getCaseAccessStatus } from "../lib/caseAccess.js";
import { computeCasePathStatuses } from "../lib/casePath.js";
import {
  extensionAllowed,
  maxUploadBytes,
  moveUploadedFile,
  parseAllowedExtensions,
  removeTemporaryUploads,
  storedFilePath,
  submissionDir,
  tempUploadDir,
} from "../lib/storage.js";
import { guardUpload } from "../lib/uploadGuard.js";
import { type AuthedRequest, requireAuth } from "../middleware/auth.js";
import { requireUuidParam } from "../middleware/validate.js";

export const deliverablesRouter = Router();

deliverablesRouter.use(requireAuth);

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, tempUploadDir()),
    filename: (_req, file, cb) => {
      const safe = file.originalname.replace(/[^a-zA-Z0-9._-]/g, "_");
      cb(null, `${randomUUID()}-${safe}`);
    },
  }),
  limits: { fileSize: maxUploadBytes() },
});

deliverablesRouter.post(
  "/:deliverableId/submissions",
  requireUuidParam("deliverableId"),
  upload.array("files", 10),
  async (req: AuthedRequest, res) => {
    const deliverable = await query<{
      id: string;
      case_id: string;
      max_size_mb: number;
      allowed_extensions: string;
      organization_id: string;
      case_status: string;
    }>(
      `SELECT d.id, d.case_id, d.max_size_mb, d.allowed_extensions,
              c.organization_id, c.status AS case_status
       FROM deliverables d
       JOIN cases c ON c.id = d.case_id
       WHERE d.id = $1`,
      [req.params.deliverableId],
    );

    const d = deliverable.rows[0];
    if (!d) {
      await removeTemporaryUploads(req.files as Express.Multer.File[] | undefined);
      return res.status(404).json({ error: "Deliverable not found" });
    }

    if (isPlatformAdmin(req.user!.role)) {
      await removeTemporaryUploads(req.files as Express.Multer.File[] | undefined);
      await recordAuditEvent({
        req,
        action: "submission.upload",
        result: "denied",
        organizationId: d.organization_id,
        resourceType: "deliverable",
        resourceId: d.id,
        details: { reason: "platform_admin_cannot_submit" },
      });
      return res.status(403).json({
        error: "Platform admins review submissions; client users upload them",
      });
    }

    if (isOrgAdmin(req.user!.role)) {
      await removeTemporaryUploads(req.files as Express.Multer.File[] | undefined);
      await recordAuditEvent({
        req,
        action: "submission.upload",
        result: "denied",
        organizationId: d.organization_id,
        resourceType: "deliverable",
        resourceId: d.id,
        details: { reason: "org_admin_cannot_submit" },
      });
      return res.status(403).json({
        error: "Organization admins follow their team's progress; analysts upload submissions",
      });
    }

    if (d.organization_id !== req.user!.organizationId) {
      await removeTemporaryUploads(req.files as Express.Multer.File[] | undefined);
      await recordAuditEvent({
        req,
        action: "submission.upload",
        result: "denied",
        organizationId: d.organization_id,
        resourceType: "deliverable",
        resourceId: d.id,
        details: { reason: "organization_mismatch" },
      });
      return res.status(403).json({ error: "Forbidden" });
    }
    if (d.case_status !== "published") {
      await removeTemporaryUploads(req.files as Express.Multer.File[] | undefined);
      return res.status(403).json({ error: "Case is not open for submissions" });
    }

    const pathRows = await query<{
      id: string;
      deliverable_count: string;
      submitted_count: string;
    }>(
      `SELECT c.id,
              COUNT(d2.id)::text AS deliverable_count,
              COUNT(s.id) FILTER (
                WHERE s.status IN ('submitted', 'under_review', 'accepted', 'revision_requested')
                  AND s.user_id = $2
              )::text AS submitted_count
       FROM cases c
       LEFT JOIN deliverables d2 ON d2.case_id = c.id
       LEFT JOIN submissions s ON s.deliverable_id = d2.id AND s.user_id = $2
       WHERE c.organization_id = $1 AND c.status = 'published'
       GROUP BY c.id
       ORDER BY c.sort_order ASC, c.created_at ASC`,
      [d.organization_id, req.user!.id],
    );
    const pathStatus = computeCasePathStatuses(
      pathRows.rows.map((row) => ({
        id: row.id,
        deliverableCount: Number(row.deliverable_count),
        submittedCount: Number(row.submitted_count),
      })),
    ).get(d.case_id);
    if (pathStatus === "locked") {
      await removeTemporaryUploads(req.files as Express.Multer.File[] | undefined);
      await recordAuditEvent({
        req,
        action: "submission.upload",
        result: "denied",
        organizationId: d.organization_id,
        resourceType: "deliverable",
        resourceId: d.id,
        details: { reason: "case_locked_in_path" },
      });
      return res.status(403).json({
        error: "This case is locked. Submit every deliverable on the previous case to unlock it.",
      });
    }

    if ((await getCaseAccessStatus(d.case_id, req.user!.id)) !== "approved") {
      await removeTemporaryUploads(req.files as Express.Multer.File[] | undefined);
      await recordAuditEvent({
        req,
        action: "submission.upload",
        result: "denied",
        organizationId: d.organization_id,
        resourceType: "deliverable",
        resourceId: d.id,
        details: { reason: "case_access_not_approved" },
      });
      return res.status(403).json({
        error: "This case opens after DFIR approves your access request.",
      });
    }

    const files = req.files as Express.Multer.File[] | undefined;
    if (!files?.length) {
      return res.status(400).json({ error: "At least one file is required" });
    }

    const allowed = parseAllowedExtensions(d.allowed_extensions);
    for (const f of files) {
      if (!extensionAllowed(f.originalname, allowed)) {
        await removeTemporaryUploads(files);
        return res.status(400).json({
          error: `File type not allowed. Allowed: ${allowed.join(", ")}`,
        });
      }
      if (f.size > d.max_size_mb * 1024 * 1024) {
        await removeTemporaryUploads(files);
        return res.status(413).json({
          error: `File exceeds the ${d.max_size_mb} MB limit for this deliverable`,
        });
      }
    }

    for (const f of files) {
      const verdict = await guardUpload(f);
      if (!verdict.ok) {
        await removeTemporaryUploads(files);
        await recordAuditEvent({
          req,
          action: "submission.upload",
          result: "denied",
          organizationId: d.organization_id,
          resourceType: "deliverable",
          resourceId: d.id,
          details: {
            reason: verdict.code,
            fileName: f.originalname,
            ...(verdict.detail ? { detail: verdict.detail } : {}),
          },
        });
        return res.status(verdict.status).json({ error: verdict.error });
      }
    }

    const existing = await query<{ id: string; status: string }>(
      `SELECT id, status FROM submissions WHERE user_id = $1 AND deliverable_id = $2`,
      [req.user!.id, d.id],
    );

    if (existing.rows[0]?.status === "accepted") {
      await removeTemporaryUploads(files);
      return res.status(409).json({ error: "Submission already accepted" });
    }

    let submissionId = existing.rows[0]?.id;
    if (!submissionId) {
      const inserted = await query<{ id: string }>(
        `INSERT INTO submissions (deliverable_id, user_id, status, submitted_at)
         VALUES ($1, $2, 'submitted', NOW())
         RETURNING id`,
        [d.id, req.user!.id],
      );
      submissionId = inserted.rows[0].id;
    } else {
      await query(
        `UPDATE submissions SET status = 'submitted', submitted_at = NOW(), updated_at = NOW()
         WHERE id = $1`,
        [submissionId],
      );
      await query(`DELETE FROM submission_files WHERE submission_id = $1`, [submissionId]);
    }

    const destDir = submissionDir(d.organization_id, d.case_id, submissionId!);

    for (const f of files) {
      const destName = f.filename;
      await moveUploadedFile(f.path, storedFilePath(destDir, destName));
      await query(
        `INSERT INTO submission_files (submission_id, original_name, stored_name, mime_type, size_bytes)
         VALUES ($1, $2, $3, $4, $5)`,
        [submissionId, f.originalname, destName, f.mimetype, f.size],
      );
    }

    await recordAuditEvent({
      req,
      action: "submission.uploaded",
      result: "success",
      organizationId: d.organization_id,
      resourceType: "submission",
      resourceId: submissionId,
      details: {
        caseId: d.case_id,
        deliverableId: d.id,
        fileCount: files.length,
        totalSizeBytes: files.reduce((total, file) => total + file.size, 0),
      },
    });
    return res.status(201).json({ submissionId, status: "submitted" });
  },
);
