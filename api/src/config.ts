import "dotenv/config";
import { z } from "zod";

const configSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
    JWT_SECRET: z.string().min(16, "JWT_SECRET must be at least 16 characters"),
    PORT: z.coerce.number().int().positive().max(65_535).default(4000),
    CORS_ORIGIN: z.string().url().default("http://localhost:5173"),
    STORAGE_DIR: z.string().min(1).default("storage"),
    MAX_UPLOAD_MB: z.coerce.number().positive().max(10_240).default(100),
    DATABASE_POOL_MAX: z.coerce.number().int().positive().max(100).default(10),
    // Number of proxies in front of the API ("true" = 1). Production runs Caddy then nginx, so it needs 2.
    TRUST_PROXY: z.string().regex(/^(true|false|[0-9]{1,2})$/).default("false"),
    UPLOAD_SCAN: z.enum(["on", "off"]).optional(),
    MFA: z.enum(["on", "off"]).optional(),
    SMTP_HOST: z.string().min(1).optional(),
    SMTP_PORT: z.coerce.number().int().positive().max(65_535).default(587),
    SMTP_SECURE: z.enum(["true", "false"]).default("false"),
    SMTP_USER: z.string().min(1).optional(),
    SMTP_PASS: z.string().min(1).optional(),
    MAIL_FROM: z.string().min(3).default("DFIR Training Portal <no-reply@localhost>"),
    TWILIO_ACCOUNT_SID: z.string().min(1).optional(),
    TWILIO_AUTH_TOKEN: z.string().min(1).optional(),
    TWILIO_FROM: z.string().min(1).optional(),
    CLAMAV_HOST: z.string().min(1).optional(),
    CLAMAV_PORT: z.coerce.number().int().positive().max(65_535).default(3310),
  })
  .superRefine((value, ctx) => {
    const mfaOn = (value.MFA ?? (value.NODE_ENV === "production" ? "on" : "off")) === "on";
    if (mfaOn && value.NODE_ENV === "production" && !value.SMTP_HOST) {
      ctx.addIssue({
        code: "custom",
        path: ["SMTP_HOST"],
        message: "SMTP_HOST is required in production while MFA is on (set MFA=off to disable)",
      });
    }
    const twilioParts = [value.TWILIO_ACCOUNT_SID, value.TWILIO_AUTH_TOKEN, value.TWILIO_FROM].filter(Boolean).length;
    if (twilioParts !== 0 && twilioParts !== 3) {
      ctx.addIssue({
        code: "custom",
        path: ["TWILIO_ACCOUNT_SID"],
        message: "Set all of TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_FROM, or none",
      });
    }
    const scanOn = (value.UPLOAD_SCAN ?? (value.NODE_ENV === "production" ? "on" : "off")) === "on";
    if (scanOn && !value.CLAMAV_HOST) {
      ctx.addIssue({
        code: "custom",
        path: ["CLAMAV_HOST"],
        message: "CLAMAV_HOST is required while UPLOAD_SCAN is on (set UPLOAD_SCAN=off to disable)",
      });
    }
    if (value.NODE_ENV === "production" && value.JWT_SECRET.length < 32) {
      ctx.addIssue({
        code: "custom",
        path: ["JWT_SECRET"],
        message: "JWT_SECRET must be at least 32 characters in production",
      });
    }
  });

// Docker passes unset optional settings as empty strings; treat them as not set.
const environment = Object.fromEntries(
  Object.entries(process.env).filter(([, value]) => value !== ""),
);
const parsed = configSchema.safeParse(environment);

if (!parsed.success) {
  const problems = parsed.error.issues
    .map((issue) => `${issue.path.join(".") || "environment"}: ${issue.message}`)
    .join("; ");
  throw new Error(`Invalid API configuration: ${problems}`);
}

export const config = {
  nodeEnv: parsed.data.NODE_ENV,
  databaseUrl: parsed.data.DATABASE_URL,
  jwtSecret: parsed.data.JWT_SECRET,
  port: parsed.data.PORT,
  corsOrigin: parsed.data.CORS_ORIGIN,
  storageDir: parsed.data.STORAGE_DIR,
  maxUploadMb: parsed.data.MAX_UPLOAD_MB,
  databasePoolMax: parsed.data.DATABASE_POOL_MAX,
  trustProxyHops:
    parsed.data.TRUST_PROXY === "true" ? 1 : parsed.data.TRUST_PROXY === "false" ? 0 : Number(parsed.data.TRUST_PROXY),
  mfaEnabled: (parsed.data.MFA ?? (parsed.data.NODE_ENV === "production" ? "on" : "off")) === "on",
  smtp: {
    host: parsed.data.SMTP_HOST,
    port: parsed.data.SMTP_PORT,
    secure: parsed.data.SMTP_SECURE === "true",
    user: parsed.data.SMTP_USER,
    pass: parsed.data.SMTP_PASS,
    from: parsed.data.MAIL_FROM,
  },
  twilio:
    parsed.data.TWILIO_ACCOUNT_SID && parsed.data.TWILIO_AUTH_TOKEN && parsed.data.TWILIO_FROM
      ? {
          accountSid: parsed.data.TWILIO_ACCOUNT_SID,
          authToken: parsed.data.TWILIO_AUTH_TOKEN,
          from: parsed.data.TWILIO_FROM,
        }
      : null,
  uploadScan:
    (parsed.data.UPLOAD_SCAN ?? (parsed.data.NODE_ENV === "production" ? "on" : "off")) === "on",
  clamavHost: parsed.data.CLAMAV_HOST,
  clamavPort: parsed.data.CLAMAV_PORT,
  isProduction: parsed.data.NODE_ENV === "production",
} as const;
