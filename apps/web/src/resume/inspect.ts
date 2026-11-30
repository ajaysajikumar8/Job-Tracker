export const MAX_RESUME_BYTES = 10 * 1024 * 1024;
/** What a DOCX may expand to. A real resume is well under 5 MB; this stops a zip bomb. */
const MAX_UNPACKED_BYTES = 50 * 1024 * 1024;
const MAX_ZIP_ENTRIES = 1000;

export const RESUME_MIME = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
} as const;
export type ResumeKind = keyof typeof RESUME_MIME;

export type ResumeCheck =
  | { ok: true; kind: ResumeKind; mime: string }
  | { ok: false; error: string };

const EOCD = 0x06054b50;
const CENTRAL_ENTRY = 0x02014b50;
const ZIP64_MARK = 0xffffffff;

/** Names and declared unpacked sizes from the zip central directory, or null if it is not a sound zip. */
function zipEntries(buffer: Buffer): { name: string; size: number }[] | null {
  const lowest = Math.max(0, buffer.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = buffer.length - 22; i >= lowest; i--) {
    if (buffer.readUInt32LE(i) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;

  const count = buffer.readUInt16LE(eocd + 10);
  let offset = buffer.readUInt32LE(eocd + 16);
  if (count > MAX_ZIP_ENTRIES || offset === ZIP64_MARK) return null;

  const entries: { name: string; size: number }[] = [];
  for (let i = 0; i < count; i++) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== CENTRAL_ENTRY) return null;
    const size = buffer.readUInt32LE(offset + 24);
    const nameLength = buffer.readUInt16LE(offset + 28);
    const skip = nameLength + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
    if (size === ZIP64_MARK || offset + 46 + skip > buffer.length) return null;
    entries.push({ name: buffer.toString("utf8", offset + 46, offset + 46 + nameLength), size });
    offset += 46 + skip;
  }
  return entries;
}

/**
 * Decides what a resume upload really is from its bytes. The file name is never used and the
 * client's MIME type is only checked against the result, so a renamed file is rejected.
 */
export function inspectResume(buffer: Buffer, declaredMime?: string): ResumeCheck {
  const fail = (error: string): ResumeCheck => ({ ok: false, error });
  if (buffer.length === 0) return fail("The file is empty.");
  if (buffer.length > MAX_RESUME_BYTES) return fail("The file is larger than 10 MB.");

  let kind: ResumeKind | undefined;
  if (buffer.subarray(0, 5).toString("latin1") === "%PDF-") {
    kind = "pdf";
  } else if (buffer.length >= 4 && buffer.readUInt32LE(0) === 0x04034b50) {
    const entries = zipEntries(buffer);
    const unpacked = entries?.reduce((sum, entry) => sum + entry.size, 0) ?? 0;
    if (
      entries?.some((entry) => entry.name === "word/document.xml") &&
      unpacked <= MAX_UNPACKED_BYTES
    ) {
      kind = "docx";
    }
  }
  if (!kind) return fail("Upload a PDF or a Word (.docx) file.");

  const mime = RESUME_MIME[kind];
  if (declaredMime && declaredMime !== mime) {
    return fail("The file type does not match its contents.");
  }
  return { ok: true, kind, mime };
}
