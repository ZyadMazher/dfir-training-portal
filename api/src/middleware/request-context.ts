import { randomUUID } from "node:crypto";
import type { NextFunction, Response } from "express";
import { logger } from "../lib/logger.js";
import type { AuthedRequest } from "./auth.js";

export type RequestWithContext = AuthedRequest & { requestId?: string };

export function requestContext(
  req: RequestWithContext,
  res: Response,
  next: NextFunction,
): void {
  const suppliedId = req.header("x-request-id");
  const requestId =
    suppliedId && suppliedId.length <= 128 && /^[a-zA-Z0-9._-]+$/.test(suppliedId)
      ? suppliedId
      : randomUUID();

  req.requestId = requestId;
  res.setHeader("X-Request-Id", requestId);

  const startedAt = performance.now();
  res.on("finish", () => {
    logger.info("http_request", {
      requestId,
      method: req.method,
      path: req.originalUrl.split("?")[0],
      statusCode: res.statusCode,
      durationMs: Math.round(performance.now() - startedAt),
      userId: req.user?.id,
      organizationId: req.user?.organizationId,
      sourceIp: req.ip,
    });
  });

  next();
}
