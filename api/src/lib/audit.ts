import type { Request } from "express";
import { query } from "../db/pool.js";
import { logger } from "./logger.js";
import type { AuthUser } from "./auth.js";

type AuditResult = "success" | "denied" | "failure";

type AuditInput = {
  req: Request & { user?: AuthUser; requestId?: string };
  action: string;
  result: AuditResult;
  actorUserId?: string | null;
  organizationId?: string | null;
  resourceType?: string | null;
  resourceId?: string | null;
  details?: Record<string, unknown>;
};

export async function recordAuditEvent(input: AuditInput): Promise<void> {
  try {
    await query(
      `INSERT INTO audit_logs
         (actor_user_id, organization_id, action, resource_type, resource_id,
          result, source_ip, request_id, details)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb)`,
      [
        input.actorUserId ?? input.req.user?.id ?? null,
        input.organizationId ?? input.req.user?.organizationId ?? null,
        input.action,
        input.resourceType ?? null,
        input.resourceId ?? null,
        input.result,
        input.req.ip || null,
        input.req.requestId ?? null,
        JSON.stringify(input.details ?? {}),
      ],
    );
  } catch (error) {
    logger.error("audit_write_failed", {
      requestId: input.req.requestId,
      action: input.action,
      error,
    });
  }
}
