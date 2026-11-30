"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button } from "../../../components/ui/button";
import { Field, Input } from "../../../components/ui/field";
import { useToast } from "../../../components/ui/toast";
import { MAX_RESUME_BYTES, RESUME_MIME } from "../../../resume/inspect";
import { removeResumeAction, uploadResumeAction } from "./actions";

type Props = {
  resume: { mime: string; size: number; uploadedAt: number; extractionFailed: boolean } | null;
  /** null: still being read. Empty string: nothing could be read from the file. */
  text: string | null;
};

const POLL_MS = 3000;
const formatSize = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export function ResumeSection({ resume, text }: Props) {
  const router = useRouter();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState<"upload" | "remove">();
  const failed = resume?.extractionFailed ?? false;
  const reading = resume !== null && text === null && !failed;

  // The worker reads the file in the background; refresh until its text arrives.
  useEffect(() => {
    if (!reading) return;
    const timer = setInterval(() => router.refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [reading, router]);

  async function upload() {
    const file = input.current?.files?.[0];
    if (!file) return setError("Choose a PDF or Word file first.");
    if (file.size > MAX_RESUME_BYTES) return setError("The file is larger than 10 MB.");
    setError(undefined);
    setBusy("upload");
    try {
      const form = new FormData();
      form.set("resume", file);
      const result = await uploadResumeAction(form);
      if (!result.ok) return setError(result.error);
      if (input.current) input.current.value = "";
      toast({ title: "Resume uploaded", description: "Reading its text in the background." });
    } catch {
      setError("The upload failed. Try again.");
    } finally {
      setBusy(undefined);
    }
  }

  async function remove() {
    setBusy("remove");
    try {
      await removeResumeAction();
      toast({ title: "Resume removed" });
    } finally {
      setBusy(undefined);
    }
  }

  const kind = resume?.mime === RESUME_MIME.pdf ? "PDF" : "Word document";

  return (
    <section aria-labelledby="resume-heading" className="mt-10 max-w-3xl border-t border-ink pt-6">
      <h2 id="resume-heading" className="font-display text-brand font-bold tracking-[-0.02em]">
        Resume
      </h2>
      <p className="mt-1 text-small text-ink-2">
        Optional. Its text gives private-job fit scoring more context. Stored encrypted on this
        computer.
      </p>

      {resume && (
        <div className="mt-4 flex flex-col gap-3 border border-line p-4">
          <p className="text-body">
            {kind}, <span className="font-mono">{formatSize(resume.size)}</span>, uploaded{" "}
            <time className="font-mono" dateTime={new Date(resume.uploadedAt).toISOString()}>
              {new Date(resume.uploadedAt).toLocaleDateString()}
            </time>
          </p>
          {reading && (
            <p role="status" className="text-small text-ink-2">
              Reading your resume…
            </p>
          )}
          {failed && text === null && (
            <p role="alert" className="text-small font-semibold text-bad">
              The text could not be read: the background task failed. Upload the file again to
              retry.
            </p>
          )}
          {text === "" && (
            <p className="text-small font-semibold text-warn">
              No readable text was found. A scanned or password-protected file can't be read.
            </p>
          )}
          {text && (
            <details>
              <summary className="cursor-pointer text-table font-semibold">Extracted text</summary>
              <pre className="mt-2 max-h-80 overflow-auto bg-surface-2 p-3 font-mono text-small whitespace-pre-wrap">
                {text}
              </pre>
            </details>
          )}
          <div>
            <Button
              variant="danger"
              onClick={remove}
              loading={busy === "remove"}
              disabled={busy !== undefined}
            >
              Remove resume
            </Button>
          </div>
        </div>
      )}

      <Field
        label={resume ? "Replace resume" : "Upload resume"}
        hint="PDF or DOCX, up to 10 MB."
        error={error}
        className="mt-4"
      >
        <div className="flex flex-wrap gap-3">
          <Input
            ref={input}
            type="file"
            accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            className="min-w-64 flex-1 cursor-pointer overflow-hidden py-0 pr-3 pl-0 text-small text-ink-2 file:mr-3 file:cursor-pointer file:border-0 file:border-r file:border-ink-3 file:bg-surface-2 file:px-4 file:py-3 file:font-body file:text-table file:font-semibold file:text-ink hover:file:bg-line"
          />
          <Button onClick={upload} loading={busy === "upload"} disabled={busy !== undefined}>
            Upload
          </Button>
        </div>
      </Field>
    </section>
  );
}
