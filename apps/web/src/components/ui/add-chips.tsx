"use client";

type Props = {
  skills: string[];
  onAdd: (skill: string) => void;
  /** Read out after the name, e.g. "add to my skills". */
  action: string;
};

/** Suggested skills, each added with one click. */
export function AddChips({ skills, onAdd, action }: Props) {
  return (
    <ul className="mt-2 flex flex-wrap gap-1.5">
      {skills.map((skill) => (
        <li key={skill}>
          <button
            type="button"
            onClick={() => onAdd(skill)}
            className="transition-ui min-h-8 cursor-pointer rounded-sm border border-ink-3 px-2 text-small hover:bg-surface-2"
          >
            <span aria-hidden="true">+ </span>
            {skill}
            <span className="sr-only">: {action}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
