import { localDate } from "../jobs/table";
import { FIELDS, type LocalJob } from "./schema";

type Sample = Pick<LocalJob, "organisation" | "title" | "sector" | "stage" | "notes"> & {
  deadline: number | null;
  followUp?: number;
};

/** Invented organisations; dates are days from today, so the dashboard is never stale. */
const SAMPLES: Sample[] = [
  {
    organisation: "Coastal Ports Trust",
    title: "Junior Engineer (Civil)",
    sector: "GOVERNMENT",
    stage: "DISCOVERED",
    deadline: 2,
    notes: "Fee receipt and photograph needed before applying.",
  },
  {
    organisation: "State Water Board",
    title: "Assistant Programmer",
    sector: "GOVERNMENT",
    stage: "DISCOVERED",
    deadline: 16,
    notes: "",
  },
  {
    organisation: "Lumen Ledger",
    title: "Frontend Developer",
    sector: "PRIVATE",
    stage: "APPLIED",
    deadline: null,
    followUp: 0,
    notes: "Applied on the careers page. Ask about the timeline.",
  },
  {
    organisation: "Fernway Labs",
    title: "Software Engineer",
    sector: "PRIVATE",
    stage: "INTERVIEW",
    deadline: null,
    followUp: 3,
    notes: "Second round: system design.",
  },
  {
    organisation: "Regional Rail Institute",
    title: "Technical Assistant",
    sector: "GOVERNMENT",
    stage: "ASSESSMENT",
    deadline: -20,
    notes: "Written test date awaited.",
  },
];

export function sampleJobs(now: number): LocalJob[] {
  const day = (offset: number) => {
    const date = new Date(now);
    date.setDate(date.getDate() + offset);
    return localDate(date);
  };
  const fieldsAt = Object.fromEntries(FIELDS.map((field) => [field, now])) as LocalJob["fieldsAt"];
  // Random ids, so samples from two devices are never taken for the same job.
  return SAMPLES.map(({ deadline, followUp, stage, ...job }) => ({
    ...job,
    id: crypto.randomUUID(),
    fieldsAt,
    link: "",
    deadlineOn: deadline === null ? null : day(deadline),
    followUpOn: followUp === undefined ? null : day(followUp),
    stage,
    rejectionReason: null,
    history: [{ id: crypto.randomUUID(), from: null, to: stage, at: now }],
    updatedAt: now,
    restoredAt: 0,
    stageAt: now,
    sample: true,
  }));
}
