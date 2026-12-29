import { Router, type Request, type Response } from "express";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { config } from "../config.js";
import { query } from "../db/pool.js";
import { recordAuditEvent } from "../lib/audit.js";
import { hashPassword, signToken, verifyPassword } from "../lib/auth.js";
import { logger } from "../lib/logger.js";
import { resendChallenge, startChallenge, verifyChallenge } from "../lib/mfa.js";
import { PASSWORD_RULE_TEXT, passwordSchema } from "../lib/passwordPolicy.js";
import { type AuthedRequest, requireAuth } from "../middleware/auth.js";

export const authRouter = Router();

const DUMMY_HASH = "$2a$10$CwTycUXWue0Thq9StjUM0uJ8.8mY7H0m3lU8vYk0yV2xk7q5G3X2e";

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  skipSuccessfulRequests: true,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message: { error: "Too many login attempts. Try again later." },
});

authRouter.post("/login", loginLimiter, async (req, res) => {
  const parsed = z
    .object({
      email: z.string().email(),
      password: z.string().min(1),
    })
    .safeParse(req.body);

  if (!parsed.success) {
    await recordAuditEvent({
      req,
      action: "auth.login",
      result: "failure",
      details: { reason: "invalid_payload" },
    });
    return res.status(400).json({ error: "Invalid email or password payload" });
  }

  const { email, password } = parsed.data;
  const result = await query<{
    id: string;
    email: string;
    password_hash: string;
    display_name: string;
    role: "platform_admin" | "org_admin" | "analyst";
    organization_id: string;
    must_change_password: boolean;
    phone: string | null;
    mfa_channel: "email" | "sms";
  }>(
    `SELECT id, email, password_hash, display_name, role, organization_id, must_change_password,
            phone, mfa_channel
     FROM users WHERE lower(email) = lower($1)`,
    [email],
  );

  const user = result.rows[0];
  // Always run one bcrypt compare so unknown emails take as long as wrong passwords.
  const passwordOk = await verifyPassword(password, user?.password_hash ?? DUMMY_HASH);
  if (!user || !passwordOk) {
    await recordAuditEvent({
      req,
      action: "auth.login",
      result: "denied",
      details: { email: email.toLowerCase(), reason: "invalid_credentials" },
    });
    return res.status(401).json({ error: "Invalid email or password" });
  }

  if (config.mfaEnabled) {
    try {
      const challenge = await startChallenge(user);
      await recordAuditEvent({
        req,
        action: "auth.mfa_sent",
        result: "success",
        actorUserId: user.id,
        organizationId: user.organization_id,
        details: { channel: challenge.channel },
      });
      return res.json({ mfaRequired: true, ...challenge });
    } catch (error) {
      logger.error("mfa_send_failed", { error });
      await recordAuditEvent({
        req,
        action: "auth.mfa_sent",
        result: "failure",
        actorUserId: user.id,
        organizationId: user.organization_id,
      });
      return res
        .status(503)
        .json({ error: "We could not send your sign-in code. Try again shortly or contact your administrator." });
    }
  }

  return finishLogin(req, res, user);
});

type LoginUser = {
  id: string;
  email: string;
  display_name: string;
  role: "platform_admin" | "org_admin" | "analyst";
  organization_id: string;
  must_change_password: boolean;
};

async function finishLogin(req: Request, res: Response, user: LoginUser) {
  const authUser = {
    id: user.id,
    email: user.email,
    displayName: user.display_name,
    role: user.role,
    organizationId: user.organization_id,
    mustChangePassword: user.must_change_password,
  };

  await recordAuditEvent({
    req,
    action: "auth.login",
    result: "success",
    actorUserId: user.id,
    organizationId: user.organization_id,
    resourceType: "user",
    resourceId: user.id,
  });

  return res.json({
    token: signToken(authUser),
    user: authUser,
  });
}

authRouter.post("/verify-otp", loginLimiter, async (req, res) => {
  const parsed = z
    .object({ challengeId: z.string().uuid(), code: z.string().regex(/^\d{6}$/) })
    .safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Enter the 6-digit code." });
  }

  const result = await verifyChallenge(parsed.data.challengeId, parsed.data.code);
  if (!result.ok) {
    await recordAuditEvent({
      req,
      action: "auth.mfa_verify",
      result: "denied",
      details: { reason: result.error },
    });
    return res.status(401).json({ error: result.error });
  }

  const found = await query<LoginUser>(
    `SELECT id, email, display_name, role, organization_id, must_change_password
     FROM users WHERE id = $1`,
    [result.userId],
  );
  const user = found.rows[0];
  if (!user) return res.status(401).json({ error: "This code has expired. Sign in again." });
  return finishLogin(req, res, user);
});

authRouter.post("/resend-otp", loginLimiter, async (req, res) => {
  const parsed = z.object({ challengeId: z.string().uuid() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid request" });
  try {
    const result = await resendChallenge(parsed.data.challengeId);
    if (!result.ok) return res.status(429).json({ error: result.error });
    return res.json({ sentTo: result.sentTo, channel: result.channel });
  } catch (error) {
    logger.error("mfa_resend_failed", { error });
    return res.status(503).json({ error: "We could not send your sign-in code. Try again shortly." });
  }
});

authRouter.post("/change-password", loginLimiter, requireAuth, async (req: AuthedRequest, res) => {
  const parsed = z
    .object({
      currentPassword: z.string().min(1),
      newPassword: passwordSchema,
    })
    .safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: PASSWORD_RULE_TEXT });
  }
  const { currentPassword, newPassword } = parsed.data;
  if (currentPassword === newPassword) {
    return res.status(400).json({ error: "Choose a password different from the temporary one" });
  }

  const found = await query<{
    password_hash: string;
    email: string;
    display_name: string;
    role: "platform_admin" | "org_admin" | "analyst";
    organization_id: string;
  }>(
    `SELECT password_hash, email, display_name, role, organization_id FROM users WHERE id = $1`,
    [req.user!.id],
  );
  const row = found.rows[0];
  if (!row || !(await verifyPassword(currentPassword, row.password_hash))) {
    await recordAuditEvent({
      req,
      action: "auth.password_change",
      result: "denied",
      details: { reason: "wrong_current_password" },
    });
    return res.status(400).json({ error: "Current password is incorrect" });
  }

  await query(`UPDATE users SET password_hash = $2, must_change_password = false, password_changed_at = NOW() WHERE id = $1`, [
    req.user!.id,
    await hashPassword(newPassword),
  ]);
  await recordAuditEvent({
    req,
    action: "auth.password_change",
    result: "success",
    resourceType: "user",
    resourceId: req.user!.id,
  });

  const authUser = {
    id: req.user!.id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    organizationId: row.organization_id,
    mustChangePassword: false,
  };
  return res.json({ token: signToken(authUser), user: authUser });
});

authRouter.get("/me", requireAuth, async (req: AuthedRequest, res) => {
  const result = await query<{ name: string }>(
    `SELECT name FROM organizations WHERE id = $1`,
    [req.user!.organizationId],
  );
  return res.json({
    user: req.user,
    organization: { id: req.user!.organizationId, name: result.rows[0]?.name ?? null },
  });
});
