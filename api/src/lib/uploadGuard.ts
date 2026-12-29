import { config } from "../config.js";
import { logger } from "./logger.js";
import { checkUploadContent } from "./uploadChecks.js";
import { scanFile } from "./virusScan.js";

export type GuardResult =
  | { ok: true }
  | { ok: false; status: number; error: string; code: "content_mismatch" | "malware" | "scanner_unavailable"; detail?: string };

/** Content check plus virus scan for one uploaded file. Used for client submissions. */
export async function guardUpload(file: { path: string; originalname: string }): Promise<GuardResult> {
  const content = await checkUploadContent(file.path, file.originalname);
  if (!content.ok) {
    return {
      ok: false,
      status: 422,
      error: `${file.originalname}: ${content.reason}.`,
      code: "content_mismatch",
    };
  }

  if (!config.uploadScan) return { ok: true };

  const scan = await scanFile(file.path, { host: config.clamavHost!, port: config.clamavPort });
  if (scan.status === "clean") return { ok: true };
  if (scan.status === "infected") {
    return {
      ok: false,
      status: 422,
      error: `${file.originalname} was blocked because the virus scan found a threat. Do not upload it again; tell your security team.`,
      code: "malware",
      detail: scan.signature,
    };
  }
  logger.error("upload_scan_unavailable", { message: scan.message });
  return {
    ok: false,
    status: 503,
    error: "Uploads are paused because the virus scanner is unavailable. Try again shortly.",
    code: "scanner_unavailable",
    detail: scan.message,
  };
}
