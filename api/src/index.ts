import { constants } from "node:fs";
import { access } from "node:fs/promises";
import cors from "cors";
import express from "express";
import rateLimit from "express-rate-limit";
import helmet from "helmet";
import multer from "multer";
import { config } from "./config.js";
import { pool, query } from "./db/pool.js";
import { logger } from "./lib/logger.js";
import { ensureStorageDirectories, removeTemporaryUploads } from "./lib/storage.js";
import { requestContext, type RequestWithContext } from "./middleware/request-context.js";
import { adminRouter } from "./routes/admin.js";
import { authRouter } from "./routes/auth.js";
import { casesRouter } from "./routes/cases.js";
import { deliverablesRouter } from "./routes/deliverables.js";
import { leaderboardRouter } from "./routes/leaderboard.js";
import { meRouter } from "./routes/me.js";
import { orgRouter } from "./routes/org.js";
import { ticketsRouter } from "./routes/tickets.js";

const app = express();
app.disable("x-powered-by");
if (config.trustProxyHops > 0) app.set("trust proxy", config.trustProxyHops);

app.use(requestContext);
app.use(helmet());
app.use(cors({ origin: config.corsOrigin, credentials: true }));
app.use(
  "/api",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 300,
    standardHeaders: "draft-8",
    legacyHeaders: false,
  }),
);
app.use(express.json({ limit: "5mb" }));
app.use(express.urlencoded({ extended: true, limit: "5mb" }));

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, service: "dfir-portal-api", version: "2" });
});

app.get("/api/ready", async (_req, res) => {
  try {
    await Promise.all([
      query("SELECT 1"),
      access(config.storageDir, constants.R_OK | constants.W_OK),
    ]);
    return res.json({ ok: true, database: "ready", storage: "ready" });
  } catch {
    return res.status(503).json({ ok: false, error: "Service dependencies are not ready" });
  }
});

app.use("/api/auth", authRouter);
app.use("/api/cases", casesRouter);
app.use("/api/deliverables", deliverablesRouter);
app.use("/api/tickets", ticketsRouter);
app.use("/api/admin", adminRouter);
app.use("/api/leaderboard", leaderboardRouter);
app.use("/api/me", meRouter);
app.use("/api/org", orgRouter);

app.use((_req, res) => {
  return res.status(404).json({ error: "Endpoint not found" });
});

app.use(async (
  err: unknown,
  req: RequestWithContext,
  res: express.Response,
  _next: express.NextFunction,
) => {
  logger.error("unhandled_request_error", {
    requestId: req.requestId,
    method: req.method,
    path: req.originalUrl.split("?")[0],
    error: err,
  });

  if (err instanceof multer.MulterError) {
    const uploadedFiles = Array.isArray(req.files)
      ? req.files
      : Object.values(req.files ?? {}).flat();
    if (req.file) uploadedFiles.push(req.file);
    await removeTemporaryUploads(uploadedFiles);
  }

  if (
    (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") ||
    (err instanceof Error && err.message.includes("File too large"))
  ) {
    return res.status(413).json({ error: "File too large" });
  }
  return res.status(500).json({ error: "Internal server error", requestId: req.requestId });
});

async function start(): Promise<void> {
  await ensureStorageDirectories();
  await query("SELECT 1");

  const server = app.listen(config.port, () => {
    logger.info("api_started", {
      port: config.port,
      environment: config.nodeEnv,
    });
  });

  async function shutdown(signal: string): Promise<void> {
    logger.info("api_shutdown_started", { signal });
    server.close(async () => {
      await pool.end();
      logger.info("api_shutdown_complete");
      process.exit(0);
    });
  }

  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));
}

start().catch((error) => {
  logger.error("api_start_failed", { error });
  process.exit(1);
});
