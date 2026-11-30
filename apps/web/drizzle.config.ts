import { defineConfig } from "drizzle-kit";

// Generation only: migrations are applied by the bootstrap step, never by drizzle-kit.
export default defineConfig({
  dialect: "sqlite",
  schema: "./src/db/schema/index.ts",
  out: "./drizzle",
});
