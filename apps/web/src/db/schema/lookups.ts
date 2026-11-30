import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { CATEGORY_KINDS, createdAt, REGION_KINDS, updatedAt } from "./columns";

// ADR 0010. Identity is one text `key`: seeded rows keep a permanent key from the seed file,
// custom rows use `custom:<uuid>`. Nothing has a foreign key to these tables; rows are deprecated,
// never deleted, so a stored key always resolves.
const lookupFlags = () => ({
  deprecated: integer("deprecated", { mode: "boolean" }).notNull().default(false),
  isCustom: integer("is_custom", { mode: "boolean" }).notNull().default(false),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const refCategories = sqliteTable("ref_categories", {
  key: text("key").primaryKey(),
  label: text("label").notNull(),
  kind: text("kind", { enum: CATEGORY_KINDS }).notNull(),
  ...lookupFlags(),
});

export const refRegions = sqliteTable("ref_regions", {
  key: text("key").primaryKey(),
  name: text("name").notNull(),
  kind: text("kind", { enum: REGION_KINDS }).notNull(),
  ...lookupFlags(),
});

export const refQualificationLevels = sqliteTable("ref_qualification_levels", {
  key: text("key").primaryKey(),
  rank: integer("rank").notNull(),
  label: text("label").notNull(),
  ...lookupFlags(),
});

export const refDisciplines = sqliteTable("ref_disciplines", {
  key: text("key").primaryKey(),
  name: text("name").notNull(),
  /** Stored as a plain key, no self foreign key, so seeding order is irrelevant. */
  parentKey: text("parent_key"),
  ...lookupFlags(),
});
