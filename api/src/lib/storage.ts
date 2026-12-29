import { access, copyFile, mkdir, rename, rm } from "node:fs/promises";
import { constants } from "node:fs";
import { basename, dirname, join, resolve, sep } from "node:path";
import type { Express } from "express";
import { config } from "../config.js";

const storageRoot = config.storageDir;

export async function ensureStorageDirectories(): Promise<void> {
  await Promise.all([
    mkdir(storageRoot, { recursive: true }),
    mkdir(tempUploadDir(), { recursive: true }),
  ]);
}

export function tempUploadDir(): string {
  return join(storageRoot, "_tmp");
}

export async function ensureDirectory(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true });
}

export function tenantCaseDir(organizationId: string, caseId: string): string {
  return join(storageRoot, "tenants", organizationId, "cases", caseId);
}

export function evidenceDir(organizationId: string, caseId: string): string {
  return join(tenantCaseDir(organizationId, caseId), "evidence");
}

export function submissionDir(
  organizationId: string,
  caseId: string,
  submissionId: string,
): string {
  return join(tenantCaseDir(organizationId, caseId), "submissions", submissionId);
}

export function maxUploadBytes(): number {
  return config.maxUploadMb * 1024 * 1024;
}

export function parseAllowedExtensions(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
}

export function extensionAllowed(filename: string, allowed: string[]): boolean {
  const ext = filename.split(".").pop()?.toLowerCase() ?? "";
  return allowed.includes(ext);
}

export function storedFilePath(directory: string, storedName: string): string {
  if (!storedName || basename(storedName) !== storedName) {
    throw new Error("Invalid stored file name");
  }

  const root = resolve(directory);
  const candidate = resolve(root, storedName);
  if (candidate !== root && !candidate.startsWith(`${root}${sep}`)) {
    throw new Error("Stored file path escapes its directory");
  }
  return candidate;
}

export const MISSING_FILE_MESSAGE =
  "This file is listed but missing from server storage. It may have been uploaded or seeded into a different storage folder.";

/** True when a stored file is on disk and readable (rows can outlive files, e.g. a different storage volume). */
export async function storedFileExists(absolute: string): Promise<boolean> {
  try {
    await access(absolute, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

export async function moveUploadedFile(source: string, destination: string): Promise<void> {
  await mkdir(dirname(destination), { recursive: true });
  try {
    await rename(source, destination);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
    await copyFile(source, destination);
    await rm(source, { force: true });
  }
}

export async function removeTemporaryUploads(
  files: Express.Multer.File[] | undefined,
): Promise<void> {
  await Promise.all((files ?? []).map((file) => rm(file.path, { force: true })));
}

export async function removeCaseStorage(
  organizationId: string,
  caseId: string,
): Promise<void> {
  await rm(tenantCaseDir(organizationId, caseId), { recursive: true, force: true });
}
