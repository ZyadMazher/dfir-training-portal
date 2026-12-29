import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const { checkHeader } = await import("./uploadChecks.js");
const { scanFile } = await import("./virusScan.js");

const EICAR = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";

/** Minimal clamd stand-in: reads a zINSTREAM upload and flags the EICAR test string. */
function fakeClamd(): Promise<{ server: Server; port: number }> {
  return new Promise((resolve) => {
    const server = createServer((socket) => {
      let received = Buffer.alloc(0);
      socket.on("data", (chunk) => {
        received = Buffer.concat([received, chunk]);
        if (received.subarray(-4).equals(Buffer.alloc(4))) {
          const infected = received.toString("latin1").includes(EICAR);
          socket.end(infected ? "stream: Eicar-Test-Signature FOUND\0" : "stream: OK\0");
        }
      });
    });
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      resolve({ server, port: typeof address === "object" && address ? address.port : 0 });
    });
  });
}

test("accepts files whose content matches the extension", () => {
  assert.equal(checkHeader("report.pdf", Buffer.from("%PDF-1.7 rest")).ok, true);
  assert.equal(checkHeader("notes.docx", Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2])).ok, true);
  assert.equal(checkHeader("log.txt", Buffer.from("plain text line")).ok, true);
  assert.equal(checkHeader("data.bin", Buffer.from([1, 2, 3])).ok, true);
});

test("rejects programs renamed as documents", () => {
  const windowsProgram = Buffer.from([0x4d, 0x5a, 0x90, 0x00]);
  assert.equal(checkHeader("report.pdf", windowsProgram).ok, false);
  assert.equal(checkHeader("notes.txt", windowsProgram).ok, false);
  assert.equal(checkHeader("a.zip", Buffer.from([0x7f, 0x45, 0x4c, 0x46])).ok, false);
});

test("rejects content that does not match the extension", () => {
  assert.equal(checkHeader("report.pdf", Buffer.from("not a pdf")).ok, false);
  assert.equal(checkHeader("notes.txt", Buffer.from([0x00, 0x01, 0x02, 0x03])).ok, false);
});

test("virus scan reports clean and infected files", async () => {
  const { server, port } = await fakeClamd();
  try {
    const dir = await mkdtemp(join(tmpdir(), "scan-"));
    const clean = join(dir, "clean.txt");
    const bad = join(dir, "bad.txt");
    await writeFile(clean, "nothing to see here");
    await writeFile(bad, EICAR);
    assert.deepEqual(await scanFile(clean, { host: "127.0.0.1", port }), { status: "clean" });
    assert.deepEqual(await scanFile(bad, { host: "127.0.0.1", port }), {
      status: "infected",
      signature: "Eicar-Test-Signature",
    });
  } finally {
    server.close();
  }
});

test("virus scan reports an error when the scanner is down", async () => {
  const dir = await mkdtemp(join(tmpdir(), "scan-"));
  const file = join(dir, "a.txt");
  await writeFile(file, "x");
  const result = await scanFile(file, { host: "127.0.0.1", port: 1, timeoutMs: 2000 });
  assert.equal(result.status, "error");
});
