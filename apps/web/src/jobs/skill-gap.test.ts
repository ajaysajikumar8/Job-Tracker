import { describe, expect, it } from "vitest";
import { skillGap } from "./skill-gap";

const names = (list: { skill: string }[]) => list.map((entry) => entry.skill);

describe("skillGap", () => {
  it("ranks what the profile lacks by how many jobs ask for it, whatever the case", () => {
    const gap = skillGap({
      jobs: [["Docker", "Python", "docker"], ["DOCKER", "Kafka"], ["Kafka"], ["docker"], []],
      own: ["python"],
      focus: [],
    });
    expect(gap.jobs).toBe(4);
    expect(gap.next).toEqual([
      { skill: "Docker", asked: 3, beside: "python" },
      { skill: "Kafka", asked: 2, beside: null },
    ]);
  });

  it("breaks a tie by closeness to known skills, then by name", () => {
    const gap = skillGap({
      jobs: [["Zig"], ["Airflow", "SQL"], ["Bash"]],
      own: ["SQL"],
      focus: [],
    });
    expect(names(gap.next)).toEqual(["Airflow", "Bash", "Zig"]);
  });

  it("names the known skill asked for beside it most often", () => {
    const gap = skillGap({
      jobs: [
        ["React", "CSS", "Git"],
        ["React", "Git"],
      ],
      own: ["CSS", "Git"],
      focus: [],
    });
    expect(gap.next).toEqual([{ skill: "React", asked: 2, beside: "Git" }]);
  });

  it("lists focus skills apart, even when owned or asked for by no job", () => {
    const gap = skillGap({
      jobs: [["React", "SQL"], ["SQL"], ["Go"]],
      own: ["React"],
      focus: ["System Design", "sql", "React"],
    });
    expect(gap.focus.map((f) => [f.skill, f.asked])).toEqual([
      ["sql", 2],
      ["React", 1],
      ["System Design", 0],
    ]);
    expect(names(gap.next)).toEqual(["Go"]);
  });

  it("offers no more than five", () => {
    const gap = skillGap({ jobs: [["a", "b", "c", "d", "e", "f", "g"]], own: [], focus: [] });
    expect(names(gap.next)).toEqual(["a", "b", "c", "d", "e"]);
  });
});
