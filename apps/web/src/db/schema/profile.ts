import { sql } from "drizzle-orm";
import { blob, check, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";
import { createdAt, FILE_KINDS, f32Vector768, updatedAt, uuidPk } from "./columns";

/** Uploaded files as BLOBs inside the encrypted database (ADR 0004 amendment). Never select `content` in list queries. */
export const files = sqliteTable("files", {
  id: uuidPk(),
  kind: text("kind", { enum: FILE_KINDS }).notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  sha256: text("sha256").notNull(),
  content: blob("content", { mode: "buffer" }).notNull(),
  createdAt: createdAt(),
});

/** The one person this install belongs to: exactly one row, `id = 1`. */
export const profile = sqliteTable(
  "profile",
  {
    id: integer("id").primaryKey(),
    manualDemographics: text("manual_demographics", { mode: "json" }),
    manualProfessionalData: text("manual_professional_data", { mode: "json" }),
    resumeFileId: text("resume_file_id").references(() => files.id, { onDelete: "set null" }),
    resumeCorpusText: text("resume_corpus_text"),
    /** Skills the AI found in the resume, waiting for the user: `{ skills, provider, model, promptVersion, generatedAt }`. Cleared on accept or dismiss. */
    suggestedSkills: text("suggested_skills", { mode: "json" }),
    /** Skills the user chose to work on next, usually after a rejection: `string[]`. */
    focusSkills: text("focus_skills", { mode: "json" }),
    embedding: f32Vector768("embedding"),
    embeddingModel: text("embedding_model"),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [check("profile_single_row", sql`${t.id} = 1`)],
);
