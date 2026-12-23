import { describe, expect, it } from "vitest";
import { type Json, type JsonObject, wrap } from "./openapi.ts";

/** Returns the components that `wrap` writes for `schema`, whose top-level type is "Shelf". */
function components(schema: JsonObject, looseObjects = false): Json | undefined {
  const document = wrap(schema, { root: "Shelf", looseObjects });
  return Object(document.components).schemas;
}

/** Returns the component that `wrap` writes for the top-level type of `schema`. */
function shelf(schema: JsonObject, looseObjects = false): Json | undefined {
  return Object(components(schema, looseObjects)).Shelf;
}

/** A closed object type whose keys are all required. */
function closed(properties: JsonObject): JsonObject {
  return {
    type: "object",
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

const string = { type: "string" };

describe("wrap", () => {
  it("writes an OpenAPI 3.1 document with the root and each $defs entry as a component", () => {
    expect(
      wrap(
        {
          $schema: "https://json-schema.org/draft/2020-12/schema",
          type: "object",
          properties: { book: { $ref: "#/$defs/Book" } },
          $defs: { Book: string },
        },
        { root: "Shelf" },
      ),
    ).toEqual({
      openapi: "3.1.0",
      info: { title: "Shelf", version: "0.0.0" },
      paths: {},
      components: {
        schemas: {
          Book: string,
          Shelf: { type: "object", properties: { book: { $ref: "#/components/schemas/Book" } } },
        },
      },
    });
  });

  it("points a root # ref at the root component", () => {
    expect(shelf({ type: "object", properties: { inner: { $ref: "#" } } })).toEqual({
      type: "object",
      properties: { inner: { $ref: "#/components/schemas/Shelf" } },
    });
  });

  it("resolves a ref whose $defs name is escaped", () => {
    const $defs = { "a/b <c>": string };
    const ref = { $ref: "#/components/schemas/a~1b <c>" };
    expect(shelf({ anyOf: [{ $ref: "#/$defs/a~1b <c>" }], $defs })).toEqual({ anyOf: [ref] });
    expect(shelf({ anyOf: [{ $ref: "#/$defs/a~1b%20%3Cc%3E" }], $defs })).toEqual({ anyOf: [ref] });
  });

  it("hoists an anchored schema into a component, before or after the ref to it", () => {
    const anchored = { $anchor: "field-value", type: "array", items: { $ref: "#field-value" } };
    const ref = { $ref: "#/components/schemas/FieldValue" };
    expect(
      components({ type: "object", properties: { a: { $ref: "#field-value" }, b: anchored } }),
    ).toEqual({
      FieldValue: { type: "array", items: ref },
      Shelf: { type: "object", properties: { a: ref, b: ref } },
    });
  });

  it("points an anchor on a component at that component", () => {
    expect(
      components({
        $anchor: "top",
        anyOf: [{ $ref: "#top" }, { $ref: "#book" }],
        $defs: { Book: { $anchor: "book", ...string } },
      }),
    ).toEqual({
      Book: string,
      Shelf: {
        anyOf: [{ $ref: "#/components/schemas/Shelf" }, { $ref: "#/components/schemas/Book" }],
      },
    });
  });

  it("splits a list of types into one member per type, each with its own keywords", () => {
    expect(
      shelf({
        description: "A label.",
        type: ["string", "integer", "null", "array"],
        minLength: 1,
        minimum: 0,
        format: "date-time",
        items: { $ref: "#" },
        required: ["unused"],
      }),
    ).toEqual({
      anyOf: [
        { type: "string", minLength: 1, format: "date-time" },
        { type: "integer", minimum: 0 },
        { type: "null" },
        { type: "array", items: { $ref: "#/components/schemas/Shelf" } },
      ],
    });
    expect(shelf({ type: ["integer", "string"], format: "uint64" })).toEqual({
      anyOf: [
        { type: "integer", format: "uint64" },
        { type: "string", format: "uint64" },
      ],
    });
  });

  it("keeps an anyOf that stands beside a list of types", () => {
    expect(
      shelf({ type: ["string", "integer"], anyOf: [{ minLength: 2 }, { minimum: 3 }] }),
    ).toEqual({
      anyOf: [{ minLength: 2 }, { minimum: 3 }],
      allOf: [{ anyOf: [string, { type: "integer" }] }],
    });
  });

  it("leaves a list of types that kubb reads correctly", () => {
    for (const schema of [
      { type: ["string", "null"] },
      { type: ["string", "integer"], enum: ["a", 1] },
    ]) {
      expect(shelf(schema)).toEqual(schema);
    }
  });

  it("folds a union of string constants into an enum", () => {
    for (const key of ["oneOf", "anyOf"]) {
      expect(
        shelf({
          description: "Where a book is.",
          [key]: [
            { const: "shelved", type: "string", description: "On its shelf." },
            { const: "lent" },
          ],
        }),
      ).toEqual({ type: "string", enum: ["shelved", "lent"] });
    }
  });

  it("keeps a union that an enum would not describe", () => {
    for (const schema of [
      { oneOf: [{ const: "a" }, { const: 1 }] },
      { oneOf: [{ const: "a" }, string] },
      { oneOf: [{ const: "a" }, { const: "a" }] },
      { oneOf: [{ const: "a", pattern: "b" }] },
      { oneOf: [{ const: "a", type: "integer" }] },
      { type: "integer", oneOf: [{ const: "a" }] },
      { enum: ["b"], oneOf: [{ const: "a" }] },
      { oneOf: [] },
    ]) {
      expect(shelf(schema)).toEqual(schema);
    }
  });

  it("drops default", () => {
    expect(
      shelf({
        properties: { copies: { type: "integer", default: 1 } },
        required: ["copies"],
        default: {},
      }),
    ).toEqual({ properties: { copies: { type: "integer" } }, required: ["copies"] });
  });

  it("drops the description of every schema, and keeps a property of that name", () => {
    const described = { description: "A word.", type: "string" };
    expect(
      components({
        ...described,
        if: described,
        contains: described,
        properties: { description: described },
        enum: [described],
        $defs: { Word: described },
      }),
    ).toEqual({
      Word: string,
      Shelf: {
        type: "string",
        if: string,
        contains: string,
        properties: { description: string },
        enum: [described],
      },
    });
  });

  it("writes a oneOf of null and a schema that refuses null as an anyOf", () => {
    const none = { type: "null" };
    const $defs = {
      Book: closed({ next: { $ref: "#/$defs/Book" } }),
      Place: { oneOf: [{ $ref: "#/$defs/Book" }, string] },
    };
    for (const other of [
      string,
      { const: "a" },
      { type: ["string", "integer"] },
      { $ref: "#/$defs/Book" },
      { $ref: "#/$defs/Place" },
      { allOf: [{ $ref: "#/$defs/Book" }, {}] },
    ]) {
      for (const oneOf of [
        [other, none],
        [none, other],
      ]) {
        const written = shelf({ oneOf, $defs });
        expect(written).toEqual({ anyOf: Object(shelf({ anyOf: oneOf, $defs })).anyOf });
      }
    }
  });

  it("keeps a oneOf of null and a schema that accepts null or may accept it", () => {
    const none = { type: "null" };
    const $defs = {
      Maybe: { type: ["string", "null"] },
      Loop: { $ref: "#/$defs/Loop" },
      Untyped: { minLength: 1 },
    };
    for (const other of [
      none,
      true,
      { type: ["string", "null"] },
      { enum: ["a", null] },
      { not: string },
      { $ref: "#/$defs/Maybe" },
      { $ref: "#/$defs/Loop" },
      { $ref: "#/$defs/Untyped" },
      { anyOf: [string, { $ref: "#/$defs/Maybe" }] },
    ]) {
      for (const oneOf of [
        [other, none],
        [none, other],
      ]) {
        expect(Object.keys(Object(shelf({ oneOf, $defs })))).toEqual(["oneOf"]);
      }
    }
    for (const schema of [
      { oneOf: [string, none], anyOf: [string, none] },
      { oneOf: [string, none, { type: "integer" }] },
    ]) {
      expect(shelf(schema)).toEqual(schema);
    }
  });

  it("keeps boolean schemas", () => {
    const schema = {
      properties: { any: true, none: false },
      additionalProperties: true,
      prefixItems: [true],
      minItems: 1,
      items: false,
    };
    expect(components({ ...schema, $defs: { Any: true } })).toEqual({ Any: true, Shelf: schema });
  });

  it("rewrites a schema in every place that holds one", () => {
    const before = { $ref: "#/$defs/Book", default: "x" };
    const after = { $ref: "#/components/schemas/Book" };
    const places = (schema: JsonObject): JsonObject => ({
      ...Object.fromEntries(
        [
          "contains",
          "contentSchema",
          "else",
          "if",
          "items",
          "not",
          "propertyNames",
          "then",
          "unevaluatedItems",
          "unevaluatedProperties",
        ].map((key) => [key, schema]),
      ),
      ...Object.fromEntries(
        ["allOf", "anyOf", "oneOf", "prefixItems"].map((key) => [key, [schema]]),
      ),
      ...Object.fromEntries(["dependentSchemas", "properties"].map((key) => [key, { a: schema }])),
      minItems: 1,
      additionalProperties: {
        patternProperties: { a: schema },
        additionalProperties: false,
      },
    });
    expect(shelf({ ...places(before), $defs: { Book: string } })).toEqual(places(after));
    expect(shelf({ additionalProperties: before, $defs: { Book: string } })).toEqual({
      additionalProperties: after,
    });
  });

  it("keeps names and data that look like keywords", () => {
    const names = {
      default: string,
      $ref: string,
      $anchor: string,
      $defs: string,
      const: string,
      type: string,
      oneOf: string,
      additionalProperties: string,
    };
    const data = {
      default: 1,
      $ref: "#/nowhere",
      $anchor: "top",
      type: ["string", "integer"],
      oneOf: [{ const: "a" }],
      additionalProperties: false,
    };
    const schema = {
      properties: names,
      required: ["default", "$ref"],
      examples: [data],
      const: data,
      enum: [data],
      "x-note": data,
    };
    expect(components({ ...schema, $defs: names }, true)).toEqual({ ...names, Shelf: schema });
    for (const name of Object.keys(names)) {
      const map = { patternProperties: { [name]: string }, additionalProperties: false };
      expect(shelf(map)).toEqual(map);
    }
  });

  it("keeps a property named __proto__", () => {
    const schema = JSON.parse('{"properties":{"__proto__":{"type":"string"}}}');
    expect(JSON.stringify(shelf(schema))).toBe(JSON.stringify(schema));
  });

  it("changes nothing in the schema it is given", () => {
    const schema = { type: ["string", "integer"], default: 1, $defs: { A: { $anchor: "a" } } };
    const before = structuredClone(schema);
    wrap(schema, { root: "Shelf" });
    expect(schema).toEqual(before);
  });

  it("refuses a ref it cannot resolve and names its location", () => {
    for (const $ref of [
      "#/$defs/Lost",
      "#lost",
      "#/properties/a",
      "https://example.com/a",
      "top",
    ]) {
      expect(() => shelf({ $anchor: "top", properties: { "a/b": { items: { $ref } } } })).toThrow(
        `#/properties/a~1b/items: the $ref "${$ref}" names no schema in this file`,
      );
    }
    expect(() => shelf({ $defs: { Book: { $dynamicRef: "#top" } } })).toThrow(
      /^#\/\$defs\/Book: \$dynamicRef/,
    );
  });

  it("refuses patternProperties that kubb would read wrongly, in both modes", () => {
    const one = { "^x-": string };
    for (const schema of [
      { patternProperties: one },
      { patternProperties: one, additionalProperties: true },
      { patternProperties: one, additionalProperties: { type: "integer" } },
      { patternProperties: one, properties: { a: string }, additionalProperties: false },
      { patternProperties: { ...one, "^y-": { type: "integer" } }, additionalProperties: false },
    ]) {
      for (const loose of [false, true]) {
        expect(() => shelf({ properties: { "a/b": schema } }, loose)).toThrow(
          /^#\/properties\/a~1b\/patternProperties: kubb reads/,
        );
      }
    }
    for (const closing of ["additionalProperties", "unevaluatedProperties"]) {
      const map = { patternProperties: one, [closing]: false };
      expect(shelf(map)).toEqual(map);
      expect(() => shelf(map, true)).toThrow(/^#\/patternProperties: kubb reads/);
    }
  });

  it("refuses items: false without prefixItems, in both modes", () => {
    for (const loose of [false, true]) {
      expect(() => shelf({ $defs: { Book: { type: "array", items: false } } }, loose)).toThrow(
        /^#\/\$defs\/Book\/items: kubb reads/,
      );
      expect(shelf({ type: "array", maxItems: 0 }, loose)).toEqual({ type: "array", maxItems: 0 });
    }
  });

  it("refuses a tuple whose length may differ from its entries, in both modes", () => {
    const prefixItems = [string, { type: "integer" }];
    for (const loose of [false, true]) {
      for (const bounds of [{}, { minItems: 1 }, { minItems: 3 }, { minItems: 2, maxItems: 3 }]) {
        expect(() => shelf({ items: { type: "array", prefixItems, ...bounds } }, loose)).toThrow(
          /^#\/items\/prefixItems: kubb reads/,
        );
      }
      for (const rest of [{ items: false }, { items: string }, { maxItems: 2 }, {}]) {
        const tuple = { type: "array", prefixItems, minItems: 2, ...rest };
        expect(shelf(tuple, loose)).toEqual(tuple);
      }
    }
  });

  it("refuses two components that would share a file name", () => {
    const anchor = (name: string) => ({ $anchor: name });
    for (const [location, schema] of [
      ["#/$defs/Shelf", { $defs: { Shelf: string } }],
      ["#/$defs/bookCopy", { $defs: { "book-copy": string, bookCopy: string } }],
      ["#/$defs/ABook", { $defs: { Abook: string, ABook: string } }],
      ["#/items", { items: anchor("shelf") }],
      ["#/items", { items: anchor("book"), $defs: { Book: string } }],
      ["#/prefixItems/1", { prefixItems: [anchor("a-b"), anchor("aB")] }],
    ] as const) {
      expect(() => shelf(schema)).toThrow(`${location}: the component name`);
    }
  });

  it("refuses an anchor given twice", () => {
    expect(() => shelf({ $defs: { A: { $anchor: "x" }, B: { $anchor: "x" } } })).toThrow(
      '#/$defs/B: the anchor "x" is given twice',
    );
  });

  it("refuses a file that holds no schema object", () => {
    for (const schema of [true, null, "a", []]) {
      expect(() => wrap(schema, { root: "Shelf" })).toThrow("#: the file holds no schema object");
    }
  });
});

describe("wrap with looseObjects", () => {
  it("opens every closed object, and closes them all without it", () => {
    const schema = {
      ...closed({ inner: closed({ a: string }), map: { additionalProperties: string } }),
      anyOf: [{ unevaluatedProperties: false }],
    };
    expect(shelf(schema)).toEqual(schema);
    expect(shelf(schema, true)).toEqual({
      type: "object",
      properties: {
        inner: { type: "object", properties: { a: string }, required: ["a"] },
        map: { additionalProperties: string },
      },
      required: ["inner", "map"],
      anyOf: [{}],
    });
  });

  it("refuses a oneOf whose opened member would accept another member's documents", () => {
    const path = closed({ path: string });
    const line = closed({ path: string, line: { type: "integer" } });
    const oneOf = [line, path];
    expect(() => shelf({ properties: { at: { oneOf } } }, true)).toThrow(
      /^#\/properties\/at\/oneOf\/1: with looseObjects this member would accept documents of #\/properties\/at\/oneOf\/0/,
    );
    expect(() => shelf({ properties: { at: { oneOf } } })).not.toThrow();
  });

  it("refuses overlap that a ref, an allOf, a nested union or a nested object hides", () => {
    const path = closed({ path: string });
    const line = closed({ path: string, line: string });
    const optional = { ...line, required: ["path"] };
    const $defs = { Path: path, Line: line };
    for (const oneOf of [
      [{ $ref: "#/$defs/Path" }, { $ref: "#/$defs/Line" }],
      [{ allOf: [path] }, line],
      [{ anyOf: [closed({ tag: { const: "x" } }), path] }, line],
      [closed({ at: path }), closed({ at: line })],
      [path, optional],
      [path, { type: "object", required: ["path"] }],
      [path, {}],
      [path, true],
      [{ type: ["object", "null"], additionalProperties: false }, { type: ["object", "string"] }],
    ]) {
      expect(() => shelf({ oneOf, $defs }, true)).toThrow(/^#\/oneOf\/\d: with looseObjects/);
    }
  });

  it("opens a oneOf whose members stay apart", () => {
    const tagged = (kind: Json, rest: JsonObject = {}) =>
      closed({ kind: { const: kind, type: "string" }, ...rest });
    const $defs = {
      Lent: tagged("lent", { to: string, next: { $ref: "#/$defs/State" } }),
      Kept: tagged("kept"),
      State: { oneOf: [{ $ref: "#/$defs/Lent" }, { $ref: "#/$defs/Kept" }] },
    };
    for (const oneOf of [
      [{ $ref: "#/$defs/Lent" }, { $ref: "#/$defs/Kept" }],
      [{ $ref: "#/$defs/State" }, tagged("lost")],
      [closed({ Book: string }), closed({ Film: string })],
      [closed({ kind: { enum: ["a", "b"] } }), closed({ kind: { enum: ["c"] } })],
      [closed({ kind: { const: 1 } }), closed({ kind: string })],
      [closed({ at: tagged("a") }), closed({ at: tagged("b") })],
      [closed({ id: string }), closed({ id: { type: "integer" } })],
      [closed({ id: string }), string, { type: "null" }],
      [closed({ id: string }), false],
      [{ allOf: [tagged("a")] }, tagged("b")],
    ]) {
      expect(() => shelf({ oneOf, $defs }, true)).not.toThrow();
    }
  });

  it("refuses an anyOf whose opened member would drop a later member's keys", () => {
    const path = closed({ path: string });
    const line = closed({ path: string, line: { type: "integer" } });
    const $defs = { Path: path, Line: line };
    for (const anyOf of [
      [path, line],
      [{ $ref: "#/$defs/Path" }, { type: "null" }, { $ref: "#/$defs/Line" }],
      [closed({ at: path }), closed({ at: line })],
      [path, true],
    ]) {
      expect(() => shelf({ properties: { at: { anyOf } }, $defs }, true)).toThrow(
        /^#\/properties\/at\/anyOf\/0: with looseObjects this member would accept documents of #\/properties\/at\/anyOf\/[12], and the generated union takes the first member that matches/,
      );
      expect(() => shelf({ properties: { at: { anyOf } }, $defs })).not.toThrow();
    }
  });

  it("opens an anyOf that drops no key the schema names", () => {
    const path = closed({ path: string });
    const line = closed({ path: string, line: { type: "integer" } });
    for (const schema of [
      { anyOf: [line, path] },
      { anyOf: [path, { type: "null" }] },
      { anyOf: [{ type: "null" }, { $ref: "#/$defs/Path" }] },
      { anyOf: [closed({ kind: { const: "a" } }), closed({ kind: { const: "b" }, note: string })] },
      { ...path, type: ["string", "object", "array", "null"], items: string },
      { ...path, type: ["object", "null"] },
    ]) {
      expect(() => shelf({ ...schema, $defs: { Path: path } }, true)).not.toThrow();
    }
  });

  it("opens an anyOf whose earlier member names every key of the later one, and refuses its reverse", () => {
    const line = { type: "integer" };
    const wide = (properties: JsonObject) => ({ ...closed(properties), required: ["path"] });
    const $defs = {
      Path: closed({ path: string }),
      Line: wide({ path: string, line }),
      Text: string,
    };
    const pairs: [Json, Json][] = [
      [wide({ path: string, line }), closed({ path: string })],
      [{ $ref: "#/$defs/Line" }, { $ref: "#/$defs/Path" }],
      [
        wide({ path: { $ref: "#/$defs/Text" }, line }),
        closed({ path: { $ref: "#/$defs/Text", minLength: 1 } }),
      ],
      [wide({ path: true, line }), closed({ path: { type: "object" } })],
      [wide({ path: { enum: ["a", "b"] }, line }), closed({ path: { const: "a" } })],
      [closed({ path: wide({ path: string, line }) }), closed({ path: { $ref: "#/$defs/Path" } })],
      [
        closed({ path: { type: "array", items: { $ref: "#/$defs/Line" } } }),
        closed({ path: { type: "array", items: { $ref: "#/$defs/Path" } } }),
      ],
    ];
    for (const [larger, smaller] of pairs) {
      expect(() => shelf({ anyOf: [larger, smaller], $defs }, true)).not.toThrow();
      expect(() => shelf({ anyOf: [smaller, larger], $defs }, true)).toThrow(
        /^#\/anyOf\/0: with looseObjects/,
      );
    }
  });

  it("refuses an anyOf when it cannot tell which keys the earlier member keeps", () => {
    const line = { type: "integer" };
    const wide = { ...closed({ path: string, line }), required: ["path"] };
    const at = (schema: Json) => ({ ...closed({ path: schema, line }), required: ["path"] });
    const $defs = {
      Path: closed({ path: string }),
      Tree: closed({ path: { type: ["object", "null"] }, next: { $ref: "#/$defs/Tree" } }),
      Copy: closed({ path: { type: ["object", "null"] }, next: { $ref: "#/$defs/Copy" } }),
    };
    const unions: Json[][] = [
      [wide, { type: "object", properties: { path: string } }],
      [wide, { ...closed({ path: string }), additionalProperties: line }],
      [wide, { properties: { path: string }, unevaluatedProperties: false }],
      [{ allOf: [wide] }, closed({ path: string })],
      [{ ...wide, $ref: "#/$defs/Path" }, closed({ path: string })],
      [{ ...wide, anyOf: [{ $ref: "#/$defs/Path" }] }, closed({ path: string })],
      [{ $ref: "#/$defs/Tree" }, { $ref: "#/$defs/Copy" }],
      [at({ type: "object" }), closed({ path: { type: "object" } })],
      [
        at({ anyOf: [string, { $ref: "#/$defs/Path" }] }),
        closed({ path: { $ref: "#/$defs/Path" } }),
      ],
      [at({ type: "array", items: { $ref: "#/$defs/Path" } }), closed({ path: { type: "array" } })],
      [
        at({ type: "array", prefixItems: [{ $ref: "#/$defs/Path" }], minItems: 1 }),
        closed({ path: { type: "array" } }),
      ],
    ];
    for (const anyOf of unions) {
      expect(() => shelf({ anyOf, $defs }, true)).toThrow(/^#\/anyOf\/0: with looseObjects/);
    }
  });

  it("opens a oneOf whose overlap does not come from a closed object", () => {
    const open = { type: "object", required: ["a"] };
    expect(() => shelf({ oneOf: [open, { type: "object" }] }, true)).not.toThrow();
  });
});
