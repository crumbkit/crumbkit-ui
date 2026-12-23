import { Ajv2020, type ValidateFunction } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import type { ZodType } from "zod";
import shelf from "./golden/library-shelf.json" with { type: "json" };
import { shelfSchema as loose } from "./golden/loose/shelfSchema.ts";
import { shelfSchema as strict } from "./golden/strict/shelfSchema.ts";
import type { Json, JsonObject } from "./openapi.ts";

// Compares the golden zod schemas with ajv, an independent JSON Schema
// validator, on documents that a seeded generator writes from the shelf's
// schema and then breaks in one place each.

const dates = ["2026-12-23T10:00:00Z", "2026-12-23T10:00:00+01:00"];
const schema: JsonObject = shelf;

/** Returns ajv's verdict on `schema`, which reads date-time as RFC 3339 and no other format. */
function oracle(): ValidateFunction {
  const dateTime = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)$/;
  return new Ajv2020({ strict: false, logger: false, formats: { "date-time": dateTime } }).compile(
    shelf,
  );
}

function isObject(value: Json | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isList(value: Json | undefined): value is readonly Json[] {
  return Array.isArray(value);
}

/** Writes documents from the shelf's schema, the same ones for the same seed. */
class Writer {
  #state: number;

  constructor(seed: number) {
    this.#state = seed;
  }

  /** Returns a number from 0 up to 1 (a linear congruential generator). */
  next(): number {
    this.#state = (this.#state * 1_664_525 + 1_013_904_223) % 2 ** 32;
    return this.#state / 2 ** 32;
  }

  pick<T>(values: readonly T[]): T {
    const value = values[Math.floor(this.next() * values.length)];
    if (value === undefined) throw new Error("the list to pick from is empty");
    return value;
  }

  /** Returns a document that `node` accepts, with fewer optional parts as `depth` grows. */
  document(node: Json | undefined, depth = 0): Json {
    if (!isObject(node)) return this.pick<Json>([1, "any", { any: [] }]);
    if (typeof node.$ref === "string") return this.document(resolveRef(node.$ref), depth + 1);
    if (node.const !== undefined) return node.const;
    if (isList(node.enum)) return this.pick(node.enum);
    const members = node.oneOf ?? node.anyOf;
    if (isList(members)) {
      return this.document(depth > 4 ? members.at(-1) : this.pick(members), depth + 1);
    }
    const types = isList(node.type) ? node.type : [node.type ?? "null"];
    const flat = types.filter((type) => type !== "array" && type !== "object");
    return this.#value(node, this.pick(depth > 4 && flat.length > 0 ? flat : types), depth);
  }

  #value(node: JsonObject, type: Json, depth: number): Json {
    switch (type) {
      case "string":
        if (node.format === "date-time") return this.pick(dates);
        return node.pattern === undefined ? this.pick(["x", "some text"]) : "bay-12";
      case "integer":
        return Math.floor(this.next() * 9) + 1;
      case "number":
        return this.next() * 9;
      case "boolean":
        return this.next() < 0.5;
      case "array":
        return this.#some(() => this.document(node.items, depth + 1));
      case "object":
        return this.#object(node, depth);
      default:
        return null;
    }
  }

  #object(node: JsonObject, depth: number): Json {
    const required = isList(node.required) ? node.required : [];
    const properties = Object.entries(isObject(node.properties) ? node.properties : {}).filter(
      ([key]) => required.includes(key) || (depth < 5 && this.next() < 0.6),
    );
    const extra = isObject(node.additionalProperties) ? node.additionalProperties : undefined;
    const keys = extra === undefined ? [] : this.#some((index) => `key-${index}`);
    return Object.fromEntries([
      ...properties.map(([key, value]) => [key, this.document(value, depth + 1)]),
      ...keys.map((key) => [key, this.document(extra, depth + 1)]),
    ]);
  }

  #some<T>(make: (index: number) => T): T[] {
    return Array.from({ length: Math.floor(this.next() * 3) }, (_, index) => make(index));
  }
}

function resolveRef(ref: string): Json | undefined {
  if (ref === "#") return schema;
  if (ref === "#field-value") return shelf.properties.notes.additionalProperties;
  return Object.entries(shelf.$defs).find(([name]) => ref === `#/$defs/${name}`)?.[1];
}

/** Returns the path of `value` and of everything inside it. */
function paths(value: Json, path: readonly string[] = []): (readonly string[])[] {
  if (typeof value !== "object" || value === null) return [path];
  return [path, ...Object.entries(value).flatMap(([key, inner]) => paths(inner, [...path, key]))];
}

/** Returns `value` with what stands at `path` replaced by the result of `change`, or removed for undefined. */
function edit(
  value: Json,
  [key, ...rest]: readonly string[],
  change: (value: Json) => Json | undefined,
): Json | undefined {
  if (key === undefined) return change(value);
  if (isList(value)) {
    return value.flatMap((item, index) =>
      String(index) === key ? (edit(item, rest, change) ?? []) : [item],
    );
  }
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([name, inner]): [string, Json][] => {
      const edited = name === key ? edit(inner, rest, change) : inner;
      return edited === undefined ? [] : [[name, edited]];
    }),
  );
}

/** The ways to break a document in one place. */
const breaks: Record<string, (value: Json, writer: Writer) => Json | undefined> = {
  remove: () => undefined,
  retype: (_, writer) => writer.pick<Json>([1.5, "zz", true, null, [], {}]),
  negate: () => -1,
  suffix: (value) => `${String(value)}-changed`,
  extra: (value) => (isObject(value) ? { ...value, unnamed: 1 } : value),
};

interface Counts {
  documents: number;
  rejected: number;
  disagreements: string[];
}

/** Compares `generated` with ajv on `size` documents and on 12 broken copies of each. */
function compare(generated: ZodType, size: number): Counts {
  const accepts = oracle();
  const writer = new Writer(20_261_223);
  const counts: Counts = { documents: 0, rejected: 0, disagreements: [] };
  const judge = (kind: string, document: Json) => {
    const expected = accepts(document);
    counts.documents += 1;
    if (!expected) counts.rejected += 1;
    if (generated.safeParse(document).success !== expected) {
      counts.disagreements.push(`${kind}: ajv ${expected ? "accepts" : "rejects"}`);
    }
  };
  for (let index = 0; index < size; index += 1) {
    const document = writer.document(schema);
    expect(accepts(document), JSON.stringify(document)).toBe(true);
    judge("valid", document);
    for (let copy = 0; copy < 12; copy += 1) {
      const [kind, change] = writer.pick(Object.entries(breaks));
      const path = writer.pick(paths(document));
      judge(kind, edit(document, path, (value) => change(value, writer)) ?? null);
    }
  }
  return counts;
}

describe("the generated schemas against ajv", () => {
  it("name the full path of a fault inside a nullable field", () => {
    const shelf = { schema: "library/shelf/v1", id: "bay-1", scanned: dates[0], books: [] };
    for (const schema of [strict, loose]) {
      expect(schema.safeParse({ ...shelf, next: null }).success).toBe(true);
      const { error } = schema.safeParse({ ...shelf, next: { ...shelf, id: 1 } });
      expect(error?.issues.map(({ path }) => path)).toEqual([["next", "id"]]);
    }
  });

  it("agree on every document when strict", () => {
    const { documents, rejected, disagreements } = compare(strict, 200);
    expect(disagreements).toEqual([]);
    expect(documents).toBe(2600);
    expect(rejected).toBeGreaterThan(1000);
  });

  it("differ only by accepting an extra key when loose", () => {
    const { disagreements } = compare(loose, 200);
    expect(new Set(disagreements)).toEqual(new Set(["extra: ajv rejects"]));
  });
});
