import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";

process.env.DATABASE_URL ??= "postgresql://test:test@localhost:5432/test";
process.env.JWT_SECRET ??= "test-secret-that-is-long-enough";

const {
  extensionAllowed,
  parseAllowedExtensions,
  storedFilePath,
} = await import("./storage.js");

test("parses and normalizes allowed file extensions", () => {
  assert.deepEqual(parseAllowedExtensions(" PDF, docx, ZIP "), ["pdf", "docx", "zip"]);
  assert.equal(extensionAllowed("incident.REPORT.PDF", ["pdf"]), true);
  assert.equal(extensionAllowed("payload.exe", ["pdf", "zip"]), false);
});

test("resolves generated stored names inside the expected directory", () => {
  const directory = join("storage", "tenants", "org", "cases", "case", "evidence");
  const result = storedFilePath(directory, "generated-report.zip");
  assert.equal(result.endsWith(join("evidence", "generated-report.zip")), true);
});

test("rejects stored names that attempt directory traversal", () => {
  const directory = join("storage", "tenants", "org", "cases", "case", "evidence");
  assert.throws(() => storedFilePath(directory, "../outside.zip"), /Invalid stored file name/);
  assert.throws(() => storedFilePath(directory, "nested/outside.zip"), /Invalid stored file name/);
});
