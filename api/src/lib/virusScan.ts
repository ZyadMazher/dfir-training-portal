import { createReadStream } from "node:fs";
import { connect } from "node:net";

export type ScanResult =
  | { status: "clean" }
  | { status: "infected"; signature: string }
  | { status: "error"; message: string };

type ScanTarget = { host: string; port: number; timeoutMs?: number };

/** Streams one file to a ClamAV daemon (clamd INSTREAM) and returns its verdict. */
export function scanFile(path: string, target: ScanTarget): Promise<ScanResult> {
  return new Promise((resolve) => {
    let settled = false;
    let reply = "";
    const socket = connect({ host: target.host, port: target.port });
    const input = createReadStream(path, { highWaterMark: 64 * 1024 });

    const finish = (result: ScanResult) => {
      if (settled) return;
      settled = true;
      input.destroy();
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(target.timeoutMs ?? 120_000, () =>
      finish({ status: "error", message: "Virus scanner timed out" }),
    );
    socket.on("error", (error) =>
      finish({ status: "error", message: `Virus scanner unreachable: ${error.message}` }),
    );
    socket.on("data", (chunk) => {
      reply += chunk.toString("utf8");
    });
    socket.on("end", () => {
      const text = reply.replace(/\0/g, "").trim();
      const found = /^stream:\s*(.+?)\s+FOUND$/.exec(text);
      if (found) return finish({ status: "infected", signature: found[1] });
      if (/^stream:\s*OK$/.test(text)) return finish({ status: "clean" });
      return finish({ status: "error", message: `Unexpected scanner reply: ${text || "empty"}` });
    });

    socket.on("connect", () => {
      socket.write("zINSTREAM\0");
      input.on("data", (chunk) => {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        const size = Buffer.alloc(4);
        size.writeUInt32BE(buffer.length, 0);
        if (!socket.write(Buffer.concat([size, buffer]))) {
          input.pause();
          socket.once("drain", () => input.resume());
        }
      });
      input.on("end", () => socket.write(Buffer.alloc(4)));
      input.on("error", (error) =>
        finish({ status: "error", message: `Could not read upload: ${error.message}` }),
      );
    });
  });
}
