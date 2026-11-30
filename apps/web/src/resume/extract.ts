import mammoth from "mammoth";
import { extractText, getDocumentProxy } from "unpdf";
import { RESUME_MIME } from "./inspect";

/** Plenty for a resume; keeps one bad file from filling the database with text. */
export const MAX_RESUME_TEXT = 200_000;

/** Plain text from a stored resume. Throws when the file cannot be read (damaged, password-protected). */
export async function extractResumeText(content: Buffer, mime: string): Promise<string> {
  let text: string;
  if (mime === RESUME_MIME.pdf) {
    const pdf = await getDocumentProxy(new Uint8Array(content));
    text = (await extractText(pdf, { mergePages: true })).text;
  } else if (mime === RESUME_MIME.docx) {
    text = (await mammoth.extractRawText({ buffer: content })).value;
  } else {
    throw new Error(`Unsupported resume type ${mime}`);
  }
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, MAX_RESUME_TEXT);
}
