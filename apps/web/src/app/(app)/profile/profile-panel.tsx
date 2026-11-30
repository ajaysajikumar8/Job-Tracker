"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { type ReactNode, useState } from "react";
import { Controller, type FieldPath, useFieldArray, useForm } from "react-hook-form";
import { FormSection as Section } from "../../../components/form-section";
import { CloseIcon } from "../../../components/icons";
import { labelOf, optionsOf } from "../../../components/lookup-options";
import { Button } from "../../../components/ui/button";
import { Checkbox } from "../../../components/ui/checkbox";
import { Combobox } from "../../../components/ui/combobox";
import { Field, Input } from "../../../components/ui/field";
import { Select } from "../../../components/ui/select";
import { useToast } from "../../../components/ui/toast";
import type { Lookups } from "../../../db/repositories/lookups";
import type { ProfileView } from "../../../db/repositories/profile";
import type { ResumeSkillStatus } from "../../../db/repositories/skills";
import { type ProfileData, type ProfileInput, profileInputSchema } from "../../../db/validation";
import { saveProfileAction } from "./actions";
import { ResumeSkills } from "./resume-skills";

type Props = {
  profile: ProfileView | null;
  lookups: Lookups;
  suggestions: string[];
  resumeSkills: ResumeSkillStatus | null;
};

const STATUS_OPTIONS = [
  { value: "completed", label: "Completed" },
  { value: "pursuing", label: "Pursuing" },
];

export function ProfilePanel(props: Props) {
  const { profile } = props;
  const hasProfile = Boolean(profile?.demographics?.dob);
  const [editing, setEditing] = useState(!hasProfile);

  if (editing) {
    return (
      <ProfileForm
        {...props}
        onDone={() => setEditing(false)}
        onCancel={hasProfile ? () => setEditing(false) : undefined}
      />
    );
  }
  return <ProfileSummary {...props} onEdit={() => setEditing(true)} />;
}

function ProfileSummary({
  profile,
  lookups,
  resumeSkills,
  onEdit,
}: Props & { onEdit: () => void }) {
  const demographics = profile?.demographics;
  const professional = profile?.professional;
  const flags = demographics?.flags ?? [];
  const rows: [string, ReactNode][] = [
    ["Date of birth", <span className="font-mono">{demographics?.dob ?? "Not set"}</span>],
    ["Category", labelOf(lookups.categories, demographics?.category)],
    [
      "Special categories",
      flags.length ? flags.map((f) => labelOf(lookups.categories, f)).join(", ") : "None",
    ],
    ["Domicile", labelOf(lookups.regions, demographics?.domicile_region)],
    [
      "Qualifications",
      professional?.qualifications?.length ? (
        <ul className="flex flex-col gap-1">
          {professional.qualifications.map((q) => (
            <li key={`${q.level}:${q.discipline}:${q.status}:${q.completed_on}`}>
              {labelOf(lookups.levels, q.level)}
              {q.discipline ? `, ${labelOf(lookups.disciplines, q.discipline)}` : ""} ({q.status}
              {q.completed_on ? `, ${q.completed_on}` : ""})
            </li>
          ))}
        </ul>
      ) : (
        "None added"
      ),
    ],
    [
      "Years of experience",
      <span className="font-mono">{professional?.years_of_experience ?? "Not set"}</span>,
    ],
    [
      "Current CTC",
      <span className="font-mono">
        {professional?.ctc === undefined
          ? "Not set"
          : `₹${professional.ctc.toLocaleString("en-IN")} / year`}
      </span>,
    ],
    [
      "Top skills",
      professional?.skills?.length ? (
        <ul className="flex flex-wrap gap-1.5">
          {professional.skills.map((skill) => (
            <li key={skill} className="rounded-sm border border-ink-3 px-2 py-0.5 text-small">
              {skill}
            </li>
          ))}
        </ul>
      ) : (
        "None added"
      ),
    ],
  ];

  return (
    <div className="max-w-3xl">
      <dl className="border-t border-ink">
        {rows.map(([term, value]) => (
          <div
            key={term}
            className="grid gap-1 border-b border-line py-3 sm:grid-cols-[13rem_1fr] sm:gap-8"
          >
            <dt className="text-table font-semibold text-ink-2">{term}</dt>
            <dd className="text-body">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-4">
        <ResumeSkills status={resumeSkills} have={professional?.skills} onReview={onEdit} />
      </div>
      <div className="mt-6 flex items-center gap-4">
        <Button variant="accent" onClick={onEdit}>
          Edit profile
        </Button>
        {profile && (
          <span className="text-small text-ink-3">
            Updated{" "}
            <time className="font-mono" dateTime={new Date(profile.updatedAt).toISOString()}>
              {new Date(profile.updatedAt).toLocaleString()}
            </time>
          </span>
        )}
      </div>
    </div>
  );
}

function ProfileForm({
  profile,
  lookups,
  suggestions,
  resumeSkills,
  onDone,
  onCancel,
}: Props & { onDone: () => void; onCancel?: () => void }) {
  const toast = useToast();
  const demographics = profile?.demographics;
  const professional = profile?.professional;
  const {
    register,
    control,
    handleSubmit,
    setError,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<ProfileInput, unknown, ProfileData>({
    resolver: zodResolver(profileInputSchema),
    defaultValues: {
      demographics: {
        dob: demographics?.dob,
        category: demographics?.category,
        flags: demographics?.flags ?? [],
        domicile_region: demographics?.domicile_region,
      },
      professional: {
        qualifications: professional?.qualifications ?? [],
        skills: professional?.skills ?? [],
        years_of_experience: professional?.years_of_experience,
        ctc: professional?.ctc,
      },
    },
  });
  const qualifications = useFieldArray({ control, name: "professional.qualifications" });
  const categories = lookups.categories;
  const flagRows = categories.filter((c) => c.kind === "special");
  const err = (path: FieldPath<ProfileInput>) => {
    const found = path
      .split(".")
      .reduce<unknown>(
        (node, part) => (node as Record<string, unknown> | undefined)?.[part],
        errors,
      );
    return (found as { message?: string } | undefined)?.message;
  };

  const onSubmit = handleSubmit(async (values) => {
    const result = await saveProfileAction(values);
    if (!result.ok) {
      for (const [path, message] of Object.entries(result.errors)) {
        setError(path as FieldPath<ProfileInput>, { message });
      }
      return;
    }
    toast({ title: "Profile saved" });
    onDone();
  });

  const optionalNumber = (value: string) => (value === "" ? undefined : Number(value));

  return (
    <form onSubmit={onSubmit} noValidate className="max-w-3xl">
      <Section title="About you" hint="Used for age, category and domicile checks.">
        <Field label="Date of birth" error={err("demographics.dob")} className="max-w-60">
          <Input
            type="date"
            {...register("demographics.dob", { setValueAs: (v) => v || undefined })}
          />
        </Field>
        <Field label="Category" error={err("demographics.category")}>
          <Controller
            control={control}
            name="demographics.category"
            render={({ field }) => (
              <Combobox
                options={optionsOf(
                  categories.filter((c) => c.kind === "reservation"),
                  [field.value],
                )}
                value={field.value}
                onValueChange={field.onChange}
                placeholder="Choose a category"
                searchPlaceholder="Search categories"
              />
            )}
          />
        </Field>
        {flagRows.length > 0 && (
          <fieldset className="flex flex-col">
            <legend className="mb-1 text-table font-semibold">Also applies to you</legend>
            <Controller
              control={control}
              name="demographics.flags"
              render={({ field }) => (
                <>
                  {optionsOf(flagRows, field.value).map((option) => (
                    <Checkbox
                      key={option.value}
                      checked={field.value?.includes(option.value) ?? false}
                      onChange={(event) =>
                        field.onChange(
                          event.target.checked
                            ? [...(field.value ?? []), option.value]
                            : (field.value ?? []).filter((key) => key !== option.value),
                        )
                      }
                    >
                      {option.label}
                    </Checkbox>
                  ))}
                </>
              )}
            />
          </fieldset>
        )}
        <Field label="Domicile" error={err("demographics.domicile_region")}>
          <Controller
            control={control}
            name="demographics.domicile_region"
            render={({ field }) => (
              <Combobox
                options={optionsOf(lookups.regions, [field.value])}
                value={field.value}
                onValueChange={field.onChange}
                placeholder="Choose a state or union territory"
                searchPlaceholder="Search states"
              />
            )}
          />
        </Field>
      </Section>

      <Section
        title="Qualifications"
        hint="Degrees and diplomas. Add each one you hold or are pursuing."
      >
        {qualifications.fields.map((row, index) => {
          const base = `professional.qualifications.${index}` as const;
          return (
            <div key={row.id} className="flex flex-col gap-4 border border-line p-4">
              <div className="flex flex-wrap items-end gap-4">
                <Field label="Level" error={err(`${base}.level`)} className="min-w-48 flex-1">
                  <Controller
                    control={control}
                    name={`${base}.level`}
                    render={({ field }) => (
                      <Select
                        options={optionsOf(lookups.levels, [field.value])}
                        value={field.value}
                        onValueChange={field.onChange}
                        placeholder="Choose a level"
                      />
                    )}
                  />
                </Field>
                <Field
                  label="Discipline"
                  error={err(`${base}.discipline`)}
                  className="min-w-48 flex-1"
                >
                  <Controller
                    control={control}
                    name={`${base}.discipline`}
                    render={({ field }) => (
                      <Combobox
                        options={optionsOf(lookups.disciplines, [field.value])}
                        value={field.value}
                        onValueChange={field.onChange}
                        placeholder="Optional"
                        searchPlaceholder="Search disciplines"
                      />
                    )}
                  />
                </Field>
              </div>
              <div className="flex flex-wrap items-end gap-4">
                <Field label="Status" className="min-w-40">
                  <Controller
                    control={control}
                    name={`${base}.status`}
                    render={({ field }) => (
                      <Select
                        options={STATUS_OPTIONS}
                        value={field.value}
                        onValueChange={field.onChange}
                      />
                    )}
                  />
                </Field>
                {watch(`${base}.status`) === "completed" && (
                  <Field label="Completed on" error={err(`${base}.completed_on`)} className="w-48">
                    <Input
                      type="date"
                      {...register(`${base}.completed_on`, { setValueAs: (v) => v || undefined })}
                    />
                  </Field>
                )}
                <Button onClick={() => qualifications.remove(index)} className="ml-auto">
                  Remove
                </Button>
              </div>
            </div>
          );
        })}
        <div>
          <Button onClick={() => qualifications.append({ level: "", status: "completed" })}>
            Add a qualification
          </Button>
        </div>
      </Section>

      <Section title="Work" hint="Experience, pay and skills feed private-job fit.">
        <div className="flex flex-wrap gap-4">
          <Field
            label="Years of experience"
            error={err("professional.years_of_experience")}
            className="w-48"
          >
            <Input
              type="number"
              inputMode="decimal"
              min={0}
              step={0.5}
              className="font-mono"
              {...register("professional.years_of_experience", { setValueAs: optionalNumber })}
            />
          </Field>
          <Field
            label="Current CTC (₹ per year)"
            hint="Optional"
            error={err("professional.ctc")}
            className="w-56"
          >
            <Input
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              className="font-mono"
              {...register("professional.ctc", { setValueAs: optionalNumber })}
            />
          </Field>
        </div>
        <Controller
          control={control}
          name="professional.skills"
          render={({ field }) => (
            <SkillsField
              value={field.value ?? []}
              onChange={field.onChange}
              suggestions={suggestions}
              resumeSkills={resumeSkills}
              error={err("professional.skills")}
            />
          )}
        />
      </Section>

      <div className="flex items-center gap-3 border-t border-ink pt-6">
        <Button type="submit" variant="accent" loading={isSubmitting}>
          Save profile
        </Button>
        {onCancel && (
          <Button onClick={onCancel} disabled={isSubmitting}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

function SkillsField({
  value,
  onChange,
  suggestions,
  resumeSkills,
  error,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  suggestions: string[];
  resumeSkills: ResumeSkillStatus | null;
  error?: string;
}) {
  const has = (skill: string) => value.some((v) => v.toLowerCase() === skill.toLowerCase());
  const add = (skill: string) => {
    const trimmed = skill.trim();
    if (trimmed && !has(trimmed)) onChange([...value, trimmed]);
  };
  const addAll = (skills: string[]) => {
    const fresh = skills.filter((s) => !has(s));
    if (fresh.length > 0) onChange([...value, ...fresh]);
  };
  const options = suggestions.filter((s) => !has(s)).map((s) => ({ value: s, label: s }));

  return (
    <Field label="Top skills" hint="Type to add your own, or pick a suggestion." error={error}>
      <Combobox
        options={options}
        onValueChange={add}
        onCreate={add}
        placeholder="Add a skill"
        searchPlaceholder="Search or type a skill"
        emptyText="Type a skill to add it."
      />
      {value.length > 0 && (
        <ul className="mt-1 flex flex-wrap gap-1.5">
          {value.map((skill) => (
            <li
              key={skill}
              className="flex items-center gap-1 rounded-sm border border-ink-3 py-0.5 pr-0.5 pl-2 text-small"
            >
              {skill}
              <button
                type="button"
                aria-label={`Remove ${skill}`}
                onClick={() => onChange(value.filter((v) => v !== skill))}
                className="transition-ui grid size-8 cursor-pointer place-items-center rounded-sm hover:bg-surface-2"
              >
                <CloseIcon />
              </button>
            </li>
          ))}
        </ul>
      )}
      <ResumeSkills status={resumeSkills} have={value} onAdd={addAll} />
    </Field>
  );
}
