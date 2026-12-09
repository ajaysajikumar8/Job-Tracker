import { describe, expect, it } from "vitest";
import { countTopics, loadTemplates, parseTemplates, summarise } from "./templates";
import { MAX_DEPTH } from "./tree";

const valid = {
  key: "sample",
  version: "1",
  title: "Sample",
  sourceUrl: "https://example.org/syllabus.pdf",
  nodes: [{ title: "A", children: [{ title: "A1" }] }, { title: "B" }],
};

describe("shipped templates", () => {
  const templates = loadTemplates();

  it("are valid, with GATE CS core and General Aptitude as separate lists", () => {
    expect(templates.map((t) => t.key)).toEqual(["gate-cs", "general-aptitude"]);
  });

  it("link to the official GATE syllabus over https", () => {
    for (const { sourceUrl } of templates) {
      expect(new URL(sourceUrl).hostname).toBe("gate2027.iitm.ac.in");
    }
  });

  it("have no repeated topic under one parent, and no typographic dashes or stray spaces", () => {
    const walk = (nodes: { title: string; children?: unknown[] }[]) => {
      expect(new Set(nodes.map((n) => n.title)).size).toBe(nodes.length);
      for (const { title, children } of nodes) {
        expect(title).not.toMatch(/[‐-―]|\s{2,}/);
        walk((children ?? []) as typeof nodes);
      }
    };
    for (const { nodes } of templates) walk(nodes);
  });

  it("summarise to a topic count", () => {
    const core = templates.find((t) => t.key === "gate-cs");
    expect(core && summarise(core).topics).toBe(countTopics(core?.nodes ?? []));
    expect(core && summarise(core).topics).toBeGreaterThan(50);
  });
});

describe("parseTemplates", () => {
  it("accepts a well-formed template", () => {
    expect(parseTemplates([valid])).toHaveLength(1);
    expect(countTopics(valid.nodes)).toBe(3);
  });

  it.each([
    ["an unknown field", { ...valid, extra: 1 }],
    ["a bad key", { ...valid, key: "Not A Key" }],
    ["a bad version", { ...valid, version: "v1" }],
    ["an http source", { ...valid, sourceUrl: "http://example.org/x" }],
    ["a javascript source", { ...valid, sourceUrl: "javascript:alert(1)" }],
    ["no topics", { ...valid, nodes: [] }],
    ["a blank title", { ...valid, nodes: [{ title: "  " }] }],
    ["an empty children list", { ...valid, nodes: [{ title: "A", children: [] }] }],
    ["notes on a topic", { ...valid, nodes: [{ title: "A", notes: "x" }] }],
  ])("rejects %s", (_name, template) => {
    expect(() => parseTemplates([template])).toThrow();
  });

  it("rejects a template too deep once the forked root is counted", () => {
    let nodes: unknown[] = [{ title: "leaf" }];
    for (let level = 1; level < MAX_DEPTH; level++)
      nodes = [{ title: `l${level}`, children: nodes }];
    expect(() => parseTemplates([{ ...valid, nodes }])).toThrow(/deeper/);
    const fits = [{ title: "x", children: [{ title: "y" }] }];
    expect(() => parseTemplates([{ ...valid, nodes: fits }])).not.toThrow();
  });

  it("rejects two templates with one key", () => {
    expect(() => parseTemplates([valid, valid])).toThrow(/Duplicate/);
  });
});
