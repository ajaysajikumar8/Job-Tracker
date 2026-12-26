// Starter syllabuses shipped with the app (ADR 0016 amendment). They are JSON files, not database
// rows: forking copies one into `syllabus_nodes`, after which the copy is the learner's own and a
// newer template version never touches it. Topic names only, taken from the official syllabus
// the file links to (PRD P3-5). Parsed on first use, so a malformed file fails the Learn page and
// the CI test, never the start-up of the tracker.
import { z } from "zod";
import { SYLLABUS_TITLE_MAX } from "../db/validation";
import gateCs from "./templates/gate-cs.json";
import generalAptitude from "./templates/general-aptitude.json";
import { MAX_DEPTH } from "./tree";

export type TemplateNode = { title: string; children?: TemplateNode[] };

const title = z.string().trim().min(1).max(SYLLABUS_TITLE_MAX);
const node: z.ZodType<TemplateNode> = z.lazy(() =>
  z.strictObject({ title, children: z.array(node).min(1).optional() }),
);

const depthOf = (nodes: TemplateNode[]): number =>
  nodes.length === 0 ? 0 : 1 + Math.max(...nodes.map((n) => depthOf(n.children ?? [])));

const templateSchema = z
  .strictObject({
    key: z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
    /** Bump on any content change; it is stored on the forked root as `<key>@<version>`. */
    version: z.string().regex(/^\d+(\.\d+)*$/),
    title,
    /** Where the topics came from: the official syllabus. */
    sourceUrl: z.url({ protocol: /^https$/ }),
    nodes: z.array(node).min(1),
  })
  // The forked root takes one level.
  .refine((t) => depthOf(t.nodes) + 1 <= MAX_DEPTH, "The template is deeper than the tree allows");

export type Template = z.infer<typeof templateSchema>;

export function parseTemplates(raw: unknown[]): Template[] {
  const templates = raw.map((item) => templateSchema.parse(item));
  const keys = new Set<string>();
  for (const { key } of templates) {
    if (keys.has(key)) throw new Error(`Duplicate template key ${key}`);
    keys.add(key);
  }
  return templates;
}

export const countTopics = (nodes: TemplateNode[]): number =>
  nodes.reduce((sum, n) => sum + 1 + countTopics(n.children ?? []), 0);

let shipped: Template[] | undefined;
/** The templates shipped with the app, in display order. */
export function loadTemplates(): Template[] {
  shipped ??= parseTemplates([gateCs, generalAptitude]);
  return shipped;
}

/** What the screen needs, with the topics so a template can be read before it is used. */
export type TemplateSummary = {
  key: string;
  title: string;
  version: string;
  topics: number;
  sourceUrl: string;
  nodes: TemplateNode[];
};

export const summarise = ({
  key,
  title,
  version,
  nodes,
  sourceUrl,
}: Template): TemplateSummary => ({
  key,
  title,
  version,
  topics: countTopics(nodes),
  sourceUrl,
  nodes,
});
