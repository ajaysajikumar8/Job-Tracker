// Plain types for the eligibility engine (ADR 0010). They mirror the Zod schemas in
// `db/validation.ts`, which the engine must not import (that file pulls in Drizzle). The tests parse
// every fixture and result with those schemas, so the two cannot drift apart.

export type QualificationStatus = "completed" | "pursuing";

/** What the engine reads from the profile. Every field may be missing: that gives `needs_info`. */
export type EligibilityProfile = {
  dob?: string;
  category?: string;
  flags?: string[];
  domicile_region?: string;
  qualifications?: {
    level: string;
    discipline?: string;
    status: QualificationStatus;
    completed_on?: string;
  }[];
};

export type AgeLimit = {
  category?: string;
  flags?: string[];
  max: number;
};

export type QualificationOption = {
  min_level: string;
  disciplines?: string[];
  must_be_completed_by?: string;
  allow_final_year?: boolean;
};

export type EligibilityCriteria = {
  schema_version: 1;
  age?: {
    min?: number;
    max: number;
    limits?: AgeLimit[];
    as_on: string;
    as_on_basis?: "last_date" | "jan_1" | "custom";
  };
  qualifications?: { options: QualificationOption[] };
  domicile?: { allowed_regions: string[] };
  allowed_categories?: string[];
  manual_checks?: string[];
};

/** Lookup data the engine cannot read itself, passed in by the loader as plain values. */
export type Lookups = {
  /** `ref_qualification_levels`: key to rank. */
  levelRank: ReadonlyMap<string, number>;
  /** `ref_disciplines`: key to `parent_key` (null for a root). */
  disciplineParent: ReadonlyMap<string, string | null>;
};

export type CheckStatus = "pass" | "fail" | "needs_info" | "not_applicable";
export type CheckName = "age" | "qualification" | "domicile" | "category";
export type EligibilityStatus = "eligible" | "ineligible" | "needs_info" | "not_evaluated";

export type CheckResult = {
  check: CheckName;
  status: CheckStatus;
  /** Stable machine code, for example `AGE_ABOVE_MAX`. */
  code: string;
  message: string;
  detail?: Record<string, unknown>;
};

export type EligibilityResult = {
  status: EligibilityStatus;
  checks: CheckResult[];
  manual_checks: string[];
  warnings: string[];
  engine_version: number;
};
