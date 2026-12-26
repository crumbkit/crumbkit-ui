import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const root = resolve(import.meta.dirname, "..");

/** The cases of the suite `gates`: the jobs of ci.yml that the ruleset of main requires. */
const gates = ["lane"];

/** Runs scripts/compliance-results.sh with `args`, and with `env` as its whole environment. */
function run(args: string[], env: Record<string, string> = {}) {
  const script = join(root, "scripts", "compliance-results.sh");
  const { status, stdout, stderr } = spawnSync("/bin/sh", [script, ...args], {
    encoding: "utf8",
    env,
  });
  return { status, stdout, stderr };
}

/** Returns the results document that the script prints when the `lane` job ended with `result`. */
function resultsFor(result: string): unknown {
  const { status, stdout, stderr } = run([`lane=${result}`]);
  expect({ status, stderr }).toEqual({ status: 0, stderr: "" });
  return JSON.parse(stdout);
}

/** Returns the text of the file `path` in the repository. */
function read(path: string): string {
  return readFileSync(join(root, path), "utf8");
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

describe("scripts/compliance-results.sh", () => {
  it("passes BASE-7, BASE-21 and the case of a job that succeeded", () => {
    expect(resultsFor("success")).toEqual({
      schema: "trew/results/v1",
      rules: [
        { id: "typescript-standards/BASE-7", result: "pass" },
        { id: "typescript-standards/BASE-21", result: "pass" },
        { id: "gates/lane", result: "pass" },
      ],
    });
  });

  it("fails BASE-7, BASE-21 and the case of a job that failed", () => {
    expect(resultsFor("failure")).toEqual({
      schema: "trew/results/v1",
      rules: [
        {
          id: "typescript-standards/BASE-7",
          result: "fail",
          output: "the lane job failed; its log in this workflow run says why",
        },
        {
          id: "typescript-standards/BASE-21",
          result: "fail",
          output: "the lane job failed; its log in this workflow run says why",
        },
        {
          id: "gates/lane",
          result: "fail",
          output: "the lane job failed; its log in this workflow run says why",
        },
      ],
    });
  });

  it("marks BASE-7, BASE-21 and the case of a job that was cancelled or skipped as not run", () => {
    for (const result of ["cancelled", "skipped"]) {
      expect(resultsFor(result)).toEqual({
        schema: "trew/results/v1",
        rules: [
          {
            id: "typescript-standards/BASE-7",
            result: "not_run",
            code: `crumbkit-ui::lanes::${result}`,
            message: `The lane job was ${result}, so this run did not judge it.`,
          },
          {
            id: "typescript-standards/BASE-21",
            result: "not_run",
            code: `crumbkit-ui::lanes::${result}`,
            message: `The lane job was ${result}, so this run did not judge it.`,
          },
          {
            id: "gates/lane",
            result: "not_run",
            code: `crumbkit-ui::lanes::${result}`,
            message: `The lane job was ${result}, so this run did not judge it.`,
          },
        ],
      });
    }
  });

  it("refuses a missing, repeated or unknown job and an unknown result, and prints no results", () => {
    for (const args of [
      [],
      ["lane=success", "lane=success"],
      ["lane=success", "advisories=success"],
      ["lane=done"],
      ["lane="],
      ["lane"],
    ]) {
      const { status, stdout, stderr } = run(args);
      expect({ args, status, stdout }).toEqual({ args, status: 2, stdout: "" });
      expect(stderr).toMatch(/^compliance-results: /);
    }
  });

  it("takes a job's result from its arguments alone", () => {
    expect(run([], { result_lane: "success" }).status).toBe(2);
    expect(run(["lane=success"], { result_lane: "failure" }).stdout).toContain('"pass"');
  });
});

describe("the suite gates", () => {
  it("has the required jobs as its cases in standards.toml", () => {
    const cases = gates.map((name) => `"${name}"`).join(", ");
    expect(read("standards.toml")).toContain(
      `[[suite]]\nname = "gates"\ngroups = ["testing"]\ncases = [${cases}]\n`,
    );
  });

  it("gets each case's result from the results job, which compliance reports with", () => {
    const results = job("results");
    expect(results).toContain(`    needs: [${gates.join(", ")}]`);
    for (const name of gates) {
      const variable = name.toUpperCase();
      expect(results).toContain(`          ${variable}: \${{ needs.${name}.result }}`);
      expect(results.join("\n")).toContain(`"${name}=$${variable}"`);
    }
    expect(results).toContain("          name: compliance-results");
    expect(job("compliance")).toContain("    needs: [results]");
    expect(job("compliance")).toContain("      results-artifact: compliance-results");
  });

  it("has only jobs that run in every run and hide no failure", () => {
    for (const name of gates) {
      const lines = job(name);
      expect(lines.filter((line) => line.startsWith("    if:"))).toEqual([]);
      expect(lines.filter((line) => line.includes("continue-on-error"))).toEqual([]);
    }
  });
});
