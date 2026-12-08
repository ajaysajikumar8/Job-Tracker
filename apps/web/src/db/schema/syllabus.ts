import { sql } from "drizzle-orm";
import {
  type AnySQLiteColumn,
  check,
  index,
  integer,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";
import { createdAt, updatedAt, uuidPk } from "./columns";

/**
 * The learner's syllabus as one tree (ADR 0016). A root is a roadmap or subject. `done`,
 * `revision_count` and `due_on` are written on leaves only; a parent's figures are derived at read
 * time and never stored. Deleting a node deletes its subtree.
 */
export const syllabusNodes = sqliteTable(
  "syllabus_nodes",
  {
    id: uuidPk(),
    parentId: text("parent_id").references((): AnySQLiteColumn => syllabusNodes.id, {
      onDelete: "cascade",
    }),
    /** Order among siblings; the tree module renumbers it 0..n-1. */
    position: integer("position").notNull().default(0),
    title: text("title").notNull(),
    notes: text("notes"),
    done: integer("done", { mode: "boolean" }).notNull().default(false),
    revisionCount: integer("revision_count").notNull().default(0),
    /** `YYYY-MM-DD`: when the next revision is due. */
    dueOn: text("due_on"),
    /** Set on the root of an imported template (`<template>@<version>`), so a second import is labelled. */
    templateKey: text("template_key"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("syllabus_nodes_parent_position_idx").on(t.parentId, t.position),
    check("syllabus_nodes_no_self_parent", sql`${t.parentId} <> ${t.id}`),
  ],
);

/**
 * One row per revision cascade, kept only so the cascade can be undone (ADR 0016): not an audit
 * trail. `entries` holds each touched node's id with the count and due date it had before.
 */
export const revisionLog = sqliteTable("revision_log", {
  id: uuidPk(),
  rootNodeId: text("root_node_id")
    .notNull()
    .references(() => syllabusNodes.id, { onDelete: "cascade" }),
  entries: text("entries", { mode: "json" }).notNull(),
  createdAt: createdAt(),
  undoneAt: integer("undone_at"),
});
