import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// BASE-7 gives each effect, such as the network, storage, the clock or the
// console, one owning module. src/kubb.ts owns the package's effects: it reads
// a schema file and sets an environment variable. The other shipped modules
// reach none. Biome's noRestrictedGlobals and noConsole, which the lane's
// `lint` step runs, catch a bare name such as `fetch(...)`, and the names
// below that biome.jsonc also denies catch the forms BASE-7 asks a review
// for, such as `globalThis.fetch`, `window.localStorage` and the clock. These
// tests show that biome.jsonc refuses each of them.

const root = resolve(import.meta.dirname, "..");
const biome = join(root, "node_modules", ".bin", "biome");
const prefix = "crumbkit-ui-effects-";

/** Runs Biome's lint with biome.jsonc on `source`, and returns its output when it fails. */
function lint(source: string): string | null {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  const file = join(directory, "probe.ts");
  writeFileSync(file, source);
  try {
    const { status, stdout, stderr } = spawnSync(biome, ["lint", `--config-path=${root}`, file], {
      encoding: "utf8",
    });
    return status === 0 ? null : `${stdout}${stderr}`;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/** Returns the shipped source files under src/: each .ts and .tsx file that is not a test. */
function shipped(): string[] {
  return readdirSync(join(root, "src")).filter(
    (name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name),
  );
}

describe("Biome's lint of BASE-7", () => {
  it("passes code that reaches no effect", () => {
    expect(lint("export const probe = [1, 2].map((n) => n + 1);\n")).toBeNull();
  });

  it("fails code that reaches the network, storage or the console by a bare name", () => {
    for (const source of [
      "export const probe = fetch;\n",
      "export const probe = localStorage;\n",
      "export const probe = sessionStorage;\n",
      'console.log("probe");\n',
    ]) {
      expect({ source, output: lint(source) }).toEqual({
        source,
        output: expect.stringMatching(/lint\/(style\/noRestrictedGlobals|suspicious\/noConsole)/),
      });
    }
  });

  it("fails code that reaches an effect through a global object", () => {
    for (const source of [
      "export const probe = globalThis.fetch;\n",
      "export const probe = window.localStorage;\n",
      "export const probe = self.sessionStorage;\n",
      'export const probe = navigator.clipboard.writeText("probe");\n',
      "export const probe = new XMLHttpRequest();\n",
      'export const probe = new WebSocket("wss://example.com");\n',
      'export const probe = new EventSource("/events");\n',
      'export const probe = indexedDB.open("probe");\n',
      'export const probe = caches.open("probe");\n',
    ]) {
      expect({ source, output: lint(source) }).toEqual({
        source,
        output: expect.stringContaining("lint/style/noRestrictedGlobals"),
      });
    }
  });

  it("fails code that reads the clock or starts a timer", () => {
    for (const source of [
      "export const probe = Date.now();\n",
      "export const probe = new Date();\n",
      "export const probe = performance.now();\n",
      "export const probe = setTimeout(() => undefined, 1);\n",
      "export const probe = setInterval(() => undefined, 1);\n",
      "export const probe = requestAnimationFrame(() => undefined);\n",
    ]) {
      expect({ source, output: lint(source) }).toEqual({
        source,
        output: expect.stringContaining("lint/style/noRestrictedGlobals"),
      });
    }
  });

  it("fails code that reaches the environment through the global process", () => {
    expect(lint("export const probe = process.env.HOME;\n")).toContain(
      "lint/style/noRestrictedGlobals",
    );
  });

  it("removes every temporary directory it makes", () => {
    const before = readdirSync(tmpdir()).filter((name) => name.startsWith(prefix));
    lint("export const probe = 1;\n");
    lint("export const probe = fetch;\n");
    expect(readdirSync(tmpdir()).filter((name) => name.startsWith(prefix))).toEqual(before);
  });
});

describe("the shipped code", () => {
  it("never reads or writes a cookie, which Biome's lint cannot see through document", () => {
    const found = shipped().filter((name) =>
      /\.cookie\b/.test(readFileSync(join(root, "src", name), "utf8")),
    );
    expect(found).toEqual([]);
  });

  it("imports Node's modules only in kubb.ts", () => {
    const importers = shipped().filter((name) => {
      const text = readFileSync(join(root, "src", name), "utf8");
      return [...text.matchAll(/(?:from|import|require)\s*\(?\s*["'`]([^"'`]+)/g)].some(
        ([, specifier = ""]) => isBuiltin(specifier),
      );
    });
    expect(importers).toEqual(["kubb.ts"]);
  });

  it("includes every module that package.json exports", () => {
    expect(shipped()).toEqual(
      expect.arrayContaining(["a11y.ts", "address.ts", "kubb.ts", "react.ts", "table.ts"]),
    );
  });
});
