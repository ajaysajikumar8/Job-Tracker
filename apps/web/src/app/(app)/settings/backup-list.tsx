import type { ReactNode } from "react";
import { formatSize } from "../../../backup/format-size";

type Props = {
  title: string;
  files: { name: string; size: number }[];
  /** Said under the list. */
  children: ReactNode;
};

/** Backup files on this computer, each with a download link. */
export function BackupList({ title, files, children }: Props) {
  if (files.length === 0) return null;
  const total = files.reduce((sum, file) => sum + file.size, 0);
  return (
    <div className="flex flex-col gap-2">
      <h2 className="font-mono text-label tracking-widest text-ink-3 uppercase">
        {title} ({files.length}, {formatSize(total)})
      </h2>
      <ul className="border-t border-ink">
        {files.map((file) => (
          <li
            key={file.name}
            className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-line py-2"
          >
            <span className="min-w-0 flex-1 font-mono text-small break-all">{file.name}</span>
            <span className="font-mono text-small text-ink-2">{formatSize(file.size)}</span>
            <a
              href={`/api/backups/${file.name}`}
              className="text-body font-semibold underline"
              download
            >
              Download
            </a>
          </li>
        ))}
      </ul>
      <p className="text-small text-ink-2">{children}</p>
    </div>
  );
}
