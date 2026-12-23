import { defineConfig } from "kubb";
import { wireTypes } from "../kubb.ts";

// Writes the golden files, which `pnpm run golden` updates and
// src/kubb.test.ts compares with a fresh run.
const shelf = { schema: "src/golden/library-shelf.json", root: "Shelf", importPath: "zod" };

export default defineConfig([
  wireTypes({ ...shelf, output: "src/golden/strict" }),
  wireTypes({ ...shelf, output: "src/golden/loose", looseObjects: true }),
]);
