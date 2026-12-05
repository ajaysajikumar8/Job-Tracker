import { describe, expect, it } from "vitest";
import { skillsNamedIn } from "./skills-in-text";

describe("skillsNamedIn", () => {
  it("finds skills whatever their case or spacing", () => {
    expect(
      skillsNamedIn("Weak in react hooks; failed the system\ndesign round.", [
        "React",
        "System Design",
        "Docker",
      ]),
    ).toEqual(["React", "System Design"]);
  });

  it("matches whole words only", () => {
    expect(skillsNamedIn("They asked about JavaScript and C++", ["Java", "C", "C++"])).toEqual([
      "C++",
    ]);
    expect(skillsNamedIn("Reactive streams", ["React"])).toEqual([]);
  });

  it("reads punctuation in a skill literally", () => {
    expect(skillsNamedIn("C#, .NET and Node.js (basics).", ["C#", ".NET", "Node.js"])).toEqual([
      "C#",
      ".NET",
      "Node.js",
    ]);
    expect(skillsNamedIn("Nodexjs", ["Node.js"])).toEqual([]);
  });

  it("offers a skill once and ignores blank ones", () => {
    expect(skillsNamedIn("SQL", ["SQL", "sql", " "])).toEqual(["SQL"]);
    expect(skillsNamedIn("", ["SQL"])).toEqual([]);
  });
});
