import { createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { config } from "../config.js";
import { query } from "../db/pool.js";
import { sendMail } from "./mailer.js";
import { sendSms } from "./sms.js";

export type MfaChannel = "email" | "sms";

export const OTP_TTL_MINUTES = 5;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_MAX_SENDS = 3;
const RESEND_COOLDOWN_SECONDS = 45;

type MfaUser = { id: string; email: string; phone: string | null; mfa_channel: MfaChannel };

function hashCode(challengeId: string, code: string): string {
  return createHmac("sha256", config.jwtSecret).update(`${challengeId}:${code}`).digest("hex");
}

export function maskDestination(user: MfaUser): string {
  if (user.mfa_channel === "sms" && user.phone) return `•••• ${user.phone.slice(-4)}`;
  const [name, domain = ""] = user.email.split("@");
  return `${name.slice(0, 1)}•••@${domain}`;
}

/** The channel actually used: text messages only when configured and the user has a number. */
export function effectiveChannel(user: MfaUser): MfaChannel {
  return user.mfa_channel === "sms" && user.phone && config.twilio ? "sms" : "email";
}

async function deliver(user: MfaUser, code: string): Promise<void> {
  const text = `Your DFIR Training Portal sign-in code is ${code}. It expires in ${OTP_TTL_MINUTES} minutes. If you did not try to sign in, tell your security team.`;
  if (effectiveChannel(user) === "sms") {
    await sendSms(user.phone!, text);
  } else {
    await sendMail(user.email, "Your DFIR Training Portal sign-in code", text);
  }
}

export async function startChallenge(user: MfaUser): Promise<{ challengeId: string; channel: MfaChannel; sentTo: string }> {
  await query(`DELETE FROM login_challenges WHERE expires_at < NOW() - INTERVAL '1 day'`);
  await query(`UPDATE login_challenges SET consumed_at = NOW() WHERE user_id = $1 AND consumed_at IS NULL`, [user.id]);

  const challengeId = randomUUID();
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await query(
    `INSERT INTO login_challenges (id, user_id, code_hash, expires_at, sends, last_sent_at)
     VALUES ($1, $2, $3, NOW() + make_interval(mins => $4), 1, NOW())`,
    [challengeId, user.id, hashCode(challengeId, code), OTP_TTL_MINUTES],
  );
  await deliver(user, code);
  return { challengeId, channel: effectiveChannel(user), sentTo: maskDestination({ ...user, mfa_channel: effectiveChannel(user) }) };
}

export type ResendResult = { ok: true; sentTo: string; channel: MfaChannel } | { ok: false; error: string };

export async function resendChallenge(challengeId: string): Promise<ResendResult> {
  const found = await query<{ user_id: string; sends: number; wait: number }>(
    `SELECT user_id, sends, GREATEST(0, CEIL(EXTRACT(EPOCH FROM (last_sent_at + make_interval(secs => $2) - NOW()))))::int AS wait
     FROM login_challenges
     WHERE id = $1 AND consumed_at IS NULL AND expires_at > NOW()`,
    [challengeId, RESEND_COOLDOWN_SECONDS],
  );
  const row = found.rows[0];
  if (!row) return { ok: false, error: "This code has expired. Sign in again." };
  if (row.sends >= OTP_MAX_SENDS) return { ok: false, error: "Too many codes requested. Sign in again later." };
  if (row.wait > 0) return { ok: false, error: `Wait ${row.wait} seconds before asking for another code.` };

  const user = await query<MfaUser>(`SELECT id, email, phone, mfa_channel FROM users WHERE id = $1`, [row.user_id]);
  if (!user.rows[0]) return { ok: false, error: "This code has expired. Sign in again." };

  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await query(
    `UPDATE login_challenges
     SET code_hash = $2, sends = sends + 1, attempts = 0, last_sent_at = NOW(), expires_at = NOW() + make_interval(mins => $3)
     WHERE id = $1`,
    [challengeId, hashCode(challengeId, code), OTP_TTL_MINUTES],
  );
  await deliver(user.rows[0], code);
  const channel = effectiveChannel(user.rows[0]);
  return { ok: true, channel, sentTo: maskDestination({ ...user.rows[0], mfa_channel: channel }) };
}

export type VerifyResult = { ok: true; userId: string } | { ok: false; error: string };

export async function verifyChallenge(challengeId: string, code: string): Promise<VerifyResult> {
  // Count the attempt first so guesses cannot be raced past the limit.
  const attempt = await query<{ user_id: string; code_hash: string }>(
    `UPDATE login_challenges SET attempts = attempts + 1
     WHERE id = $1 AND consumed_at IS NULL AND expires_at > NOW() AND attempts < $2
     RETURNING user_id, code_hash`,
    [challengeId, OTP_MAX_ATTEMPTS],
  );
  const row = attempt.rows[0];
  if (!row) return { ok: false, error: "This code has expired or was tried too many times. Sign in again." };

  const expected = Buffer.from(row.code_hash, "hex");
  const given = Buffer.from(hashCode(challengeId, code), "hex");
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) {
    return { ok: false, error: "That code is not correct." };
  }

  const used = await query(`UPDATE login_challenges SET consumed_at = NOW() WHERE id = $1 AND consumed_at IS NULL RETURNING id`, [challengeId]);
  if (!used.rows[0]) return { ok: false, error: "This code has already been used." };
  return { ok: true, userId: row.user_id };
}
