import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

// CI's `standards` and `compliance` jobs pass GitHub's `needs` to trew's
// compliance.yml, whose `trew results from-jobs` gives each rule and case
// that a `[[job]]` of standards.toml judges that job's result.

const root = resolve(import.meta.dirname, "..");

/** The cases of the suite `gates`: the jobs of ci.yml that the ruleset of main requires. */
const gates = ["lane"];

/** Returns the text of the file `path` in the repository. */
function read(path: string): string {
  return readFileSync(join(root, path), "utf8");
}

/** Returns the ids that the `[[job]]` named `name` judges, or undefined when there is none. */
function judges(name: string): string[] | undefined {
  const entry = new RegExp(`\\[\\[job\\]\\]\\nname = "${name}"\\njudges = \\[([^\\]]*)\\]`).exec(
    read("standards.toml"),
  );
  return entry?.[1] === undefined
    ? undefined
    : [...entry[1].matchAll(/"([^"]+)"/g)].map((id) => id[1] ?? "");
}

/**
 * Returns the lines of the job `name` in ci.yml, from its key to the next line that is indented as
 * little as the key. It reads the file by its indentation, which needs no YAML package.
 */
function job(name: string): string[] {
  const lines = read(".github/workflows/ci.yml").split("\n");
  const start = lines.indexOf(`  ${name}:`) + 1;
  expect(start, `ci.yml has a job ${name}`).toBeGreaterThan(0);
  const length = lines.slice(start).findIndex((line) => line !== "" && !line.startsWith("   "));
  return lines.slice(start, length === -1 ? undefined : start + length);
}

describe("the results of CI's jobs", () => {
  it("gives BASE-7, BASE-21 and the lane's case the lane job's result", () => {
    expect(read("standards.toml")).toContain('schema = "trew/standards/v3"\n');
    expect(judges("lane")).toEqual([
      "typescript-standards/BASE-7",
      "typescript-standards/BASE-21",
      "gates/lane",
    ]);
  });

  it("gives REPO-12 the file-size job's result", () => {
    expect(judges("file-size")).toEqual(["repo-standards/REPO-12"]);
  });

  it("runs file-size on pull requests, in the merge queue and on main, at the index's commit", () => {
    const fileSize = job("file-size");
    expect(fileSize).toContain(
      "    if: github.event_name == 'pull_request' || github.event_name == 'merge_group' || github.ref == 'refs/heads/main'",
    );
    const commit = /^commit = "([0-9a-f]{40})"$/m.exec(read("standards/repo-standards.toml"))?.[1];
    expect(commit).toMatch(/^[0-9a-f]{40}$/);
    expect(fileSize).toContain(
      `    uses: crumbkit/standards/.github/workflows/file-size.yml@${commit ?? ""}`,
    );
  });

  it("passes the lane's and file-size's results to trew from every run on main that is not a merge-queue run", () => {
    const compliance = job("compliance");
    expect(compliance).toContain(`    needs: [${[...gates, "file-size"].join(", ")}]`);
    const condition = compliance.indexOf("    if: >-");
    expect(compliance.slice(condition, condition + 5)).toEqual([
      "    if: >-",
      "      !cancelled()",
      "      && github.event_name != 'pull_request'",
      "      && github.event_name != 'merge_group'",
      "      && github.ref == 'refs/heads/main'",
    ]);
    expect(compliance).toContain(`      needs: \${{ toJSON(needs) }}`);
    expect(compliance.join("\n")).not.toContain("results-artifact");
  });

  it("makes the required check `standards / compliance` wait for the lane and file-size on each pull request", () => {
    const standards = job("standards");
    expect(standards).toContain(`    needs: [${[...gates, "file-size"].join(", ")}]`);
    const condition = standards.indexOf("    if: >-");
    expect(condition).toBeGreaterThan(-1);
    expect(standards.slice(condition, condition + 4)).toEqual([
      "    if: >-",
      "      !cancelled()",
      "      && github.event_name == 'pull_request'",
      "    permissions:",
    ]);
    expect(standards).toContain(`      needs: \${{ toJSON(needs) }}`);
    expect(standards).toContain("      gate: true");
  });

  it("keeps no job or script of its own that writes a results file", () => {
    const ci = read(".github/workflows/ci.yml");
    expect(ci).not.toContain("compliance-results");
    expect(ci).not.toContain("\n  results:\n");
    expect(existsSync(join(root, "scripts", "compliance-results.sh"))).toBe(false);
  });
});

describe("the suite gates", () => {
  it("has the required jobs as its cases in standards.toml", () => {
    const cases = gates.map((name) => `"${name}"`).join(", ");
    expect(read("standards.toml")).toContain(
      `[[suite]]\nname = "gates"\ngroups = ["testing"]\ncases = [${cases}]\n`,
    );
  });

  it("has only jobs that run in every run and hide no failure", () => {
    for (const name of gates) {
      const lines = job(name);
      expect(lines.filter((line) => line.startsWith("    if:"))).toEqual([]);
      expect(lines.filter((line) => line.includes("continue-on-error"))).toEqual([]);
    }
  });
});
