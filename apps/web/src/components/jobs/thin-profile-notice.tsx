import Link from "next/link";

/** Shown when AI is on and the profile has no resume text: a skills list alone separates jobs poorly. */
export function ThinProfileNotice() {
  return (
    <p
      role="note"
      className="rounded-sm border border-warn bg-warn-bg px-3 py-2 text-small text-warn"
    >
      Your profile has no resume text, so fit scores are rough.{" "}
      <Link href="/profile" className="font-semibold underline">
        Upload a resume
      </Link>{" "}
      to improve them.
    </p>
  );
}
