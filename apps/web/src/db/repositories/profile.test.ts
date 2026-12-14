import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedLookups } from "../seed/seed";
import { createTestDb } from "../testing";
import { profileInputSchema } from "../validation";
import { listLookups } from "./lookups";
import {
  addFocusSkills,
  addProfileSkill,
  getProfile,
  listSkillSuggestions,
  saveProfile,
} from "./profile";
import { confirmRecoveryKey, isRecoveryKeyConfirmed } from "./settings";

let t: Awaited<ReturnType<typeof createTestDb>>;
beforeEach(async () => {
  t = await createTestDb();
});
afterEach(() => t.cleanup());

const valid = {
  demographics: { dob: "1998-04-12", category: "cat:obc", domicile_region: "reg:kerala" },
  professional: { years_of_experience: 2, skills: ["TypeScript"] },
};
const parse = (input: unknown) => profileInputSchema.parse(input);

describe("profile", () => {
  it("is undefined before the first save", async () => {
    expect(await getProfile(t.db)).toBeUndefined();
  });

  it("saves, reads back and bumps updated_at on a second save", async () => {
    await saveProfile(t.db, parse(valid), 1000);
    const first = await getProfile(t.db);
    expect(first?.demographics?.category).toBe("cat:obc");
    expect(first?.updatedAt).toBe(1000);

    await saveProfile(t.db, parse({ ...valid, professional: { years_of_experience: 3 } }), 2000);
    const second = await getProfile(t.db);
    expect(second?.professional?.years_of_experience).toBe(3);
    expect(second?.updatedAt).toBe(2000);
  });
});

describe("focus skills", () => {
  it("survive a profile save and leave its updated_at alone", async () => {
    await saveProfile(t.db, parse(valid), 1000);
    await addFocusSkills(t.db, ["SQL"]);
    expect(await getProfile(t.db)).toMatchObject({ focusSkills: ["SQL"], updatedAt: 1000 });

    await saveProfile(t.db, parse(valid), 2000);
    expect((await getProfile(t.db))?.focusSkills).toEqual(["SQL"]);
  });
});

describe("addProfileSkill", () => {
  it("adds the skill, takes it off the focus list and keeps the rest", async () => {
    await saveProfile(t.db, parse(valid), 1000);
    await addFocusSkills(t.db, ["Docker", "SQL"]);

    expect(await addProfileSkill(t.db, "docker", 2000)).toBe(true);
    expect(await getProfile(t.db)).toMatchObject({
      demographics: valid.demographics,
      professional: { years_of_experience: 2, skills: ["TypeScript", "docker"] },
      focusSkills: ["SQL"],
      updatedAt: 2000,
    });
  });

  it("changes nothing for a skill already listed, in any case or spacing", async () => {
    await saveProfile(t.db, parse(valid), 1000);
    expect(await addProfileSkill(t.db, " typescript ", 2000)).toBe(true);
    expect(await getProfile(t.db)).toMatchObject({
      professional: { skills: ["TypeScript"] },
      updatedAt: 1000,
    });
  });

  it("starts a profile when there is none", async () => {
    await addProfileSkill(t.db, "Git");
    expect((await getProfile(t.db))?.professional?.skills).toEqual(["Git"]);
  });

  it("refuses to go past what the profile form accepts", async () => {
    const skills = Array.from({ length: 50 }, (_, i) => `skill ${i}`);
    await saveProfile(t.db, parse({ ...valid, professional: { years_of_experience: 2, skills } }));
    expect(await addProfileSkill(t.db, "Git")).toBe(false);
    expect((await getProfile(t.db))?.professional?.skills).toHaveLength(50);
  });
});

describe("profileInputSchema", () => {
  it("rejects missing core fields, a future DOB and fractional CTC", () => {
    expect(profileInputSchema.safeParse({ demographics: {}, professional: {} }).success).toBe(
      false,
    );
    const future = { ...valid, demographics: { ...valid.demographics, dob: "2999-01-01" } };
    expect(profileInputSchema.safeParse(future).success).toBe(false);
    const ctc = { ...valid, professional: { ...valid.professional, ctc: 10.5 } };
    expect(profileInputSchema.safeParse(ctc).success).toBe(false);
  });

  it("rejects unknown keys", () => {
    const extra = { ...valid, demographics: { ...valid.demographics, caste_certificate: "x" } };
    expect(profileInputSchema.safeParse(extra).success).toBe(false);
  });

  it("trims skills and drops case-insensitive duplicates", () => {
    const out = parse({
      ...valid,
      professional: { years_of_experience: 1, skills: [" React ", "react", "Go"] },
    });
    expect(out.professional.skills).toEqual(["React", "Go"]);
  });
});

describe("listSkillSuggestions", () => {
  it("returns saved skills once each, ignoring case and spacing", async () => {
    await saveProfile(t.db, parse(valid));
    expect(await listSkillSuggestions(t.db)).toEqual(["TypeScript"]);
  });
});

describe("lookups and settings", () => {
  it("lists seeded lookups", async () => {
    await seedLookups(t);
    const lookups = await listLookups(t.db);
    expect(lookups.categories.some((c) => c.key === "cat:obc")).toBe(true);
    expect(lookups.levels.length).toBeGreaterThan(0);
  });

  it("remembers that the recovery key was confirmed", async () => {
    expect(await isRecoveryKeyConfirmed(t.db)).toBe(false);
    await confirmRecoveryKey(t.db);
    await confirmRecoveryKey(t.db);
    expect(await isRecoveryKeyConfirmed(t.db)).toBe(true);
  });
});
