import type { NextFunction, Request, Response } from "express";
import { query } from "../db/pool.js";
import { recordAuditEvent } from "../lib/audit.js";
import { type AuthUser, type Role, isPlatformAdmin, verifyToken } from "../lib/auth.js";

export type AuthedRequest = Request & { user?: AuthUser; requestId?: string };

export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) {
    await recordAuditEvent({
      req,
      action: "auth.token",
      result: "denied",
      details: { reason: "missing_bearer_token" },
    });
    return res.status(401).json({ error: "Unauthorized" });
  }
  try {
    req.user = verifyToken(header.slice(7));
  } catch {
    await recordAuditEvent({
      req,
      action: "auth.token",
      result: "denied",
      details: { reason: "invalid_or_expired_token" },
    });
    return res.status(401).json({ error: "Invalid or expired token" });
  }

  // Trust the database, not the token: removed users and role changes take effect immediately.
  const current = await query<{
    email: string;
    display_name: string;
    role: Role;
    organization_id: string;
    must_change_password: boolean;
    password_changed_epoch: string | null;
  }>(
    `SELECT email, display_name, role, organization_id, must_change_password,
            FLOOR(EXTRACT(EPOCH FROM password_changed_at))::bigint::text AS password_changed_epoch
     FROM users WHERE id = $1`,
    [req.user.id],
  );
  const row = current.rows[0];
  // Tokens issued before the last password change are no longer valid.
  const changedAt = row?.password_changed_epoch ? Number(row.password_changed_epoch) : 0;
  if (!row || (req.user.issuedAt ?? 0) < changedAt) {
    await recordAuditEvent({
      req,
      action: "auth.token",
      result: "denied",
      details: { reason: row ? "token_before_password_change" : "user_no_longer_exists" },
    });
    return res.status(401).json({ error: "Invalid or expired token" });
  }
  req.user = {
    id: req.user.id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    organizationId: row.organization_id,
    mustChangePassword: row.must_change_password,
  };

  // A login created with a temporary password may only change it until it does.
  if (req.user.mustChangePassword) {
    const path = req.originalUrl.split("?")[0];
    if (path !== "/api/auth/me" && path !== "/api/auth/change-password") {
      return res.status(403).json({
        error: "Choose your own password before continuing.",
        code: "password_change_required",
      });
    }
  }
  return next();
}

export function requireRole(...roles: Role[]) {
  return async (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (!req.user || !roles.includes(req.user.role)) {
      await recordAuditEvent({
        req,
        action: "authorization.role",
        result: "denied",
        details: { requiredRoles: roles, actualRole: req.user?.role ?? null },
      });
      return res.status(403).json({ error: "Forbidden" });
    }
    return next();
  };
}

export async function requirePlatformAdmin(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
) {
  if (!req.user || !isPlatformAdmin(req.user.role)) {
    await recordAuditEvent({
      req,
      action: "authorization.platform_admin",
      result: "denied",
      details: { actualRole: req.user?.role ?? null },
    });
    return res.status(403).json({ error: "Forbidden" });
  }
  return next();
}
