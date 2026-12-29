import { open } from "node:fs/promises";

const HEADER_BYTES = 8192;

type Signature = { offset: number; bytes: number[] };

const ZIP: Signature[] = [
  { offset: 0, bytes: [0x50, 0x4b, 0x03, 0x04] },
  { offset: 0, bytes: [0x50, 0x4b, 0x05, 0x06] },
];
const OLE: Signature[] = [{ offset: 0, bytes: [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1] }];

/** Binary formats we expect to recognise by their first bytes. */
const BINARY_SIGNATURES: Record<string, Signature[]> = {
  pdf: [{ offset: 0, bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] }],
  zip: ZIP,
  docx: ZIP,
  xlsx: ZIP,
  pptx: ZIP,
  odt: ZIP,
  doc: OLE,
  xls: OLE,
  ppt: OLE,
  png: [{ offset: 0, bytes: [0x89, 0x50, 0x4e, 0x47] }],
  jpg: [{ offset: 0, bytes: [0xff, 0xd8, 0xff] }],
  jpeg: [{ offset: 0, bytes: [0xff, 0xd8, 0xff] }],
  gif: [{ offset: 0, bytes: [0x47, 0x49, 0x46, 0x38] }],
  "7z": [{ offset: 0, bytes: [0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c] }],
  gz: [{ offset: 0, bytes: [0x1f, 0x8b] }],
  rar: [{ offset: 0, bytes: [0x52, 0x61, 0x72, 0x21] }],
  tar: [{ offset: 257, bytes: [0x75, 0x73, 0x74, 0x61, 0x72] }],
  pcap: [
    { offset: 0, bytes: [0xd4, 0xc3, 0xb2, 0xa1] },
    { offset: 0, bytes: [0xa1, 0xb2, 0xc3, 0xd4] },
    { offset: 0, bytes: [0x4d, 0x3c, 0xb2, 0xa1] },
    { offset: 0, bytes: [0xa1, 0xb2, 0x3c, 0x4d] },
    { offset: 0, bytes: [0x0a, 0x0d, 0x0d, 0x0a] },
  ],
  pcapng: [{ offset: 0, bytes: [0x0a, 0x0d, 0x0d, 0x0a] }],
};

const TEXT_EXTENSIONS = new Set(["txt", "csv", "log", "json", "md", "xml", "eml", "tsv", "yaml", "yml"]);

/** Program files are never accepted from client users, whatever the file is called. */
const EXECUTABLE_SIGNATURES: { name: string; bytes: number[] }[] = [
  { name: "Windows program", bytes: [0x4d, 0x5a] },
  { name: "Linux program", bytes: [0x7f, 0x45, 0x4c, 0x46] },
  { name: "macOS program", bytes: [0xcf, 0xfa, 0xed, 0xfe] },
  { name: "macOS program", bytes: [0xce, 0xfa, 0xed, 0xfe] },
  { name: "macOS program", bytes: [0xca, 0xfe, 0xba, 0xbe] },
];

function matches(header: Buffer, signature: Signature): boolean {
  if (header.length < signature.offset + signature.bytes.length) return false;
  return signature.bytes.every((byte, index) => header[signature.offset + index] === byte);
}

function looksLikeText(header: Buffer): boolean {
  if (header.length >= 2) {
    const utf16 =
      (header[0] === 0xff && header[1] === 0xfe) || (header[0] === 0xfe && header[1] === 0xff);
    if (utf16) return true;
  }
  return !header.includes(0);
}

export type ContentCheck = { ok: true } | { ok: false; reason: string };

/** Checks that a file's first bytes match its extension and that it is not a program. */
export function checkHeader(filename: string, header: Buffer): ContentCheck {
  const extension = filename.split(".").pop()?.toLowerCase() ?? "";

  for (const executable of EXECUTABLE_SIGNATURES) {
    if (executable.bytes.every((byte, index) => header[index] === byte)) {
      return { ok: false, reason: `${executable.name} files cannot be uploaded` };
    }
  }

  const binary = BINARY_SIGNATURES[extension];
  if (binary) {
    return binary.some((signature) => matches(header, signature))
      ? { ok: true }
      : { ok: false, reason: `The file content does not match its .${extension} type` };
  }
  if (TEXT_EXTENSIONS.has(extension)) {
    return looksLikeText(header)
      ? { ok: true }
      : { ok: false, reason: `The file content does not look like a .${extension} text file` };
  }
  return { ok: true };
}

export async function checkUploadContent(path: string, filename: string): Promise<ContentCheck> {
  const handle = await open(path, "r");
  try {
    const header = Buffer.alloc(HEADER_BYTES);
    const { bytesRead } = await handle.read(header, 0, HEADER_BYTES, 0);
    return checkHeader(filename, header.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}
