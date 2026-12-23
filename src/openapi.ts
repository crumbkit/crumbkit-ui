// Wraps one JSON Schema 2020-12 file as an OpenAPI 3.1 document that holds
// only components, drops the descriptions, which kubb would write into the
// runtime schemas, and rewrites the schemas that kubb would misread. It walks
// only the places where JSON Schema holds a schema, so a property named
// `default`, or a constant that looks like a schema, keeps its text. It reads
// no file: src/kubb.ts does.

/** A JSON value. */
export type Json = null | boolean | number | string | readonly Json[] | JsonObject;

/** A JSON object. */
export interface JsonObject {
  readonly [key: string]: Json;
}

export interface WrapOptions {
  /** The name of the component that holds the file's top-level schema. */
  readonly root: string;
  /** Whether each object type accepts keys the schema does not name. */
  readonly looseObjects?: boolean;
}

/** A schema that a ref can name, and the component it becomes. */
interface Target {
  readonly component: string;
  readonly schema: JsonObject | boolean;
}

/** The keywords that hold one schema. */
const single = new Set([
  "additionalProperties",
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
]);
/** The keywords that hold a list of schemas. */
const lists = new Set(["allOf", "anyOf", "oneOf", "prefixItems"]);
/** The keywords that hold schemas by name. */
const maps = new Set(["$defs", "dependentSchemas", "patternProperties", "properties"]);

const numeric = ["minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum", "multipleOf"];
/** The keywords that constrain only values of one type. */
const typeKeywords = new Map([
  [
    "array",
    [
      "items",
      "prefixItems",
      "minItems",
      "maxItems",
      "uniqueItems",
      "contains",
      "minContains",
      "maxContains",
      "unevaluatedItems",
    ],
  ],
  [
    "object",
    [
      "properties",
      "required",
      "additionalProperties",
      "propertyNames",
      "patternProperties",
      "minProperties",
      "maxProperties",
      "dependentRequired",
      "dependentSchemas",
      "unevaluatedProperties",
    ],
  ],
  ["string", ["pattern", "minLength", "maxLength", "format"]],
  ["integer", [...numeric, "format"]],
  ["number", [...numeric, "format"]],
]);
const typed = new Set([...typeKeywords.values()].flat());

function isObject(value: Json | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isList(value: Json | undefined): value is readonly Json[] {
  return Array.isArray(value);
}

/** Returns `name` as one step of a JSON pointer. */
function step(name: string): string {
  return name.replaceAll("~", "~0").replaceAll("/", "~1");
}

function pascal(name: string): string {
  return name
    .split(/[^\p{L}\p{N}]+/u)
    .map((word) => word.slice(0, 1).toUpperCase() + word.slice(1))
    .join("");
}

/** Returns `node` with each schema directly inside it replaced by what `visit` returns for it. */
function mapSchemas(
  node: JsonObject,
  at: string,
  visit: (schema: Json, at: string) => Json,
): JsonObject {
  const entries = Object.entries(node).map(([key, value]): [string, Json] => {
    const here = `${at}/${key}`;
    if (single.has(key)) return [key, visit(value, here)];
    if (lists.has(key) && isList(value)) {
      return [key, value.map((schema, index) => visit(schema, `${here}/${index}`))];
    }
    if (maps.has(key) && isObject(value)) {
      const schemas = Object.entries(value).map(([name, schema]): [string, Json] => [
        name,
        visit(schema, `${here}/${step(name)}`),
      ]);
      return [key, Object.fromEntries(schemas)];
    }
    return [key, value];
  });
  return Object.fromEntries(entries);
}

/** Turns a union of string constants into an enum, whose generated schema has `.options`. */
function foldConstants(node: JsonObject): JsonObject {
  if ("enum" in node || "const" in node) return node;
  const { type = "string" } = node;
  if (type !== "string" && !(isList(type) && type.includes("string"))) return node;
  for (const key of ["oneOf", "anyOf"]) {
    const { [key]: members, ...rest } = node;
    if (!isList(members) || members.length === 0) continue;
    const values = members.flatMap((member) => stringConstant(member) ?? []);
    if (values.length < members.length) continue;
    // A value that two members of a oneOf name matches both, so it is invalid.
    if (key === "oneOf" && new Set(values).size < values.length) continue;
    return { ...rest, type: "string", enum: values };
  }
  return node;
}

/** Returns the string that `schema` holds as a constant, when it says nothing else but words. */
function stringConstant(schema: Json): string | undefined {
  if (!isObject(schema)) return undefined;
  const { const: value, type = "string", description, title, ...rest } = schema;
  return typeof value === "string" && type === "string" && Object.keys(rest).length === 0
    ? value
    : undefined;
}

/**
 * Turns a list of two or more types besides null into an anyOf with one
 * member per type. A node with an enum keeps its list, which kubb reads.
 */
function splitTypes(node: JsonObject): JsonObject {
  const { type, ...rest } = node;
  if (!isList(type) || type.filter((each) => each !== "null").length < 2) return node;
  if ("enum" in node || "const" in node) return node;
  const members = type.map((each) => {
    const keywords = typeKeywords.get(String(each)) ?? [];
    const own = Object.entries(rest).filter(
      ([key, value]) =>
        keywords.includes(key) &&
        // A text format such as date-time says nothing about a number.
        (key !== "format" || each === "string" || /^(u?int|float|double)/.test(String(value))),
    );
    return { type: each, ...Object.fromEntries(own) };
  });
  const shared = Object.fromEntries(Object.entries(rest).filter(([key]) => !typed.has(key)));
  if (!("anyOf" in shared)) return { ...shared, anyOf: members };
  const all = isList(shared.allOf) ? shared.allOf : [];
  return { ...shared, allOf: [...all, { anyOf: members }] };
}

/** Whether `node` is a oneOf of null and one schema that surely refuses null, so an anyOf says the same. */
function unitesNull(node: JsonObject, targets: ReadonlyMap<string, Target>): boolean {
  const { oneOf, anyOf } = node;
  if (!isList(oneOf) || oneOf.length !== 2 || anyOf !== undefined) return false;
  const [first = true, last = true] = oneOf;
  const isNull = (member: Json) => isObject(member) && member.type === "null";
  return (isNull(first) || isNull(last)) && apart(first, last, targets);
}

/** Drops the keywords that make an object type refuse a key it does not name. */
function open(node: JsonObject): JsonObject {
  const closing = (key: string) =>
    key === "additionalProperties" || key === "unevaluatedProperties";
  return Object.fromEntries(
    Object.entries(node).filter(([key, value]) => !(closing(key) && value === false)),
  );
}

/** The JSON types of the values `node` accepts, with integer as number. */
function typesOf(node: JsonObject): readonly Json[] {
  const { type } = node;
  if (type === undefined) return ["null", "boolean", "number", "string", "array", "object"];
  return (isList(type) ? type : [type]).map((each) => (each === "integer" ? "number" : each));
}

function typeOf(value: Json): string {
  if (value === null) return "null";
  return isList(value) ? "array" : typeof value;
}

/** The only values `node` accepts, or undefined when it lists none. */
function valuesOf(node: JsonObject): readonly Json[] | undefined {
  if (node.const !== undefined) return [node.const];
  return isList(node.enum) ? node.enum : undefined;
}

/** Whether `value` may match `node`, judged by the node's types and listed values. */
function mayHold(node: JsonObject, value: Json): boolean {
  const type = typeOf(value);
  if (!typesOf(node).includes(type)) return false;
  // Two objects or two lists count as equal, so an uncertain case is refused.
  const same = (each: Json) =>
    each === value || (typeof value === "object" && value !== null && typeOf(each) === type);
  return valuesOf(node)?.some(same) ?? true;
}

/** The schema that `node` puts on its property `key`, where `opened` lets it take any other key. */
function propertyOf(node: JsonObject, key: string, opened: boolean): Json {
  const { properties, patternProperties, additionalProperties = true } = node;
  const named =
    isObject(properties) && Object.hasOwn(properties, key) ? properties[key] : undefined;
  if (named !== undefined) return named;
  if (patternProperties !== undefined) return true;
  return opened && additionalProperties === false ? true : additionalProperties;
}

function requiredOf(node: JsonObject): readonly string[] {
  return isList(node.required) ? node.required.filter((key) => typeof key === "string") : [];
}

/** Whether `node` holds a closed object type, itself or through a ref. */
function closes(node: Json, targets: ReadonlyMap<string, Target>, seen = new Set<Json>()): boolean {
  if (!isObject(node) || seen.has(node)) return false;
  seen.add(node);
  if (node.additionalProperties === false || node.unevaluatedProperties === false) return true;
  const inner: Json[] = [targets.get(String(node.$ref))?.schema ?? true];
  mapSchemas(node, "", (schema) => {
    inner.push(schema);
    return schema;
  });
  return inner.some((schema) => closes(schema, targets, seen));
}

/** The answers to one question about two schemas, by the first and then the second. */
type Answers = Map<Json, Map<Json, boolean>>;

/** Returns what `answer` returns for the two schemas, and asks it once. */
function once(known: Answers, first: Json, second: Json, answer: () => boolean): boolean {
  const answers = known.get(first) ?? new Map<Json, boolean>();
  known.set(first, answers);
  const before = answers.get(second);
  if (before !== undefined) return before;
  // A recursive type asks the same question again, and that one proves nothing.
  answers.set(second, false);
  const result = answer();
  answers.set(second, result);
  return result;
}

/**
 * Whether no document can match both `opened`, once its closed objects take
 * other keys, and `written`. It answers false when it cannot tell.
 */
function apart(
  opened: Json,
  written: Json,
  targets: ReadonlyMap<string, Target>,
  known: Answers = new Map(),
): boolean {
  if (opened === false || written === false) return true;
  if (!isObject(opened) || !isObject(written)) return false;
  const both = (left: Json, right: Json) => apart(left, right, targets, known);
  const parts = (node: JsonObject): Json[] => [
    targets.get(String(node.$ref))?.schema ?? true,
    ...(isList(node.allOf) ? node.allOf : []),
  ];
  const unions = (node: JsonObject) => [node.oneOf, node.anyOf].filter(isList);
  return once(
    known,
    opened,
    written,
    () =>
      apartByKeywords(opened, written, both) ||
      parts(opened).some((part) => both(part, written)) ||
      parts(written).some((part) => both(opened, part)) ||
      unions(opened).some((members) => members.every((member) => both(member, written))) ||
      unions(written).some((members) => members.every((member) => both(opened, member))),
  );
}

/** Answers `apart` from the values, the types and the required keys of the two schemas alone. */
function apartByKeywords(
  opened: JsonObject,
  written: JsonObject,
  both: (opened: Json, written: Json) => boolean,
): boolean {
  if (valuesOf(opened)?.every((value) => !mayHold(written, value))) return true;
  if (valuesOf(written)?.every((value) => !mayHold(opened, value))) return true;
  const shared = typesOf(opened).filter((type) => typesOf(written).includes(type));
  if (shared.some((type) => type !== "object")) return false;
  return (
    shared.length === 0 ||
    [...requiredOf(opened), ...requiredOf(written)].some((key) =>
      both(propertyOf(opened, key, true), propertyOf(written, key, false)),
    )
  );
}

/**
 * Whether the generated `earlier` keeps every key of each document that both
 * it and `later` accept. It answers false when it cannot tell.
 */
function keeps(
  earlier: Json,
  later: Json,
  targets: ReadonlyMap<string, Target>,
  known: Answers = new Map(),
): boolean {
  if (earlier === true || later === false) return true;
  if (!isObject(earlier) || !isObject(later)) return false;
  const inner = (left: Json, right: Json) => keeps(left, right, targets, known);
  const targetOf = ({ $ref }: JsonObject) => targets.get(String($ref))?.schema;
  return once(known, earlier, later, () => {
    const { $ref, description, ...rest } = earlier;
    if ($ref !== undefined) {
      return Object.keys(rest).length === 0 && inner(targetOf(earlier) ?? false, later);
    }
    if (later.$ref !== undefined) return inner(earlier, targetOf(later) ?? true);

    const types = valuesOf(later)?.map(typeOf) ?? typesOf(later);
    const shared = typesOf(earlier).filter((type) => types.includes(type));
    if (!shared.includes("array") && !shared.includes("object")) return true;
    if (["allOf", "anyOf", "oneOf"].some((key) => key in earlier)) return false;
    return (
      (!shared.includes("array") || keepsItems(earlier, later, inner)) &&
      (!shared.includes("object") || keepsKeys(earlier, later, inner))
    );
  });
}

/** Answers `keeps` for the lists that both schemas accept. */
function keepsItems(
  earlier: JsonObject,
  later: JsonObject,
  inner: (earlier: Json, later: Json) => boolean,
): boolean {
  if ("prefixItems" in earlier || "prefixItems" in later) return false;
  return inner(earlier.items ?? true, later.items ?? true);
}

/** Answers `keeps` for the objects that both schemas accept. */
function keepsKeys(
  earlier: JsonObject,
  later: JsonObject,
  inner: (earlier: Json, later: Json) => boolean,
): boolean {
  if (later.additionalProperties !== false) return false;
  const named = isObject(earlier.properties) ? earlier.properties : {};
  return Object.entries(later.properties ?? {}).every(
    ([key, schema]) => Object.hasOwn(named, key) && inner(named[key] ?? false, schema),
  );
}

/**
 * Refuses a union where opening one member would make it accept another
 * member's documents. A oneOf would then reject a document that matches both.
 * The generated anyOf returns what its first matching member keeps, so only a
 * later member's documents can lose keys there, and only keys that the first
 * one does not name.
 */
function refuseOverlap(node: JsonObject, at: string, targets: ReadonlyMap<string, Target>): void {
  for (const key of ["oneOf", "anyOf"]) {
    const { [key]: union } = node;
    const members = isList(union) ? union : [];
    for (const [index, member] of members.entries()) {
      if (!closes(member, targets)) continue;
      const other = members.findIndex(
        (each, position) =>
          (key === "oneOf"
            ? position !== index
            : position > index && !keeps(member, each, targets)) && !apart(member, each, targets),
      );
      if (other === -1) continue;
      const harm =
        key === "oneOf"
          ? "a oneOf rejects a document that matches two members"
          : "the generated union takes the first member that matches and drops the keys that member does not name";
      throw new Error(
        `${at}/${key}/${index}: with looseObjects this member would accept documents of ${at}/${key}/${other}, and ${harm}. Give each member a required tag field with a constant of its own.`,
      );
    }
  }
}

/** Refuses the maps, empty lists and tuples that kubb reads as another schema. */
function refuseMisread(node: JsonObject, at: string): void {
  const { patternProperties, properties, prefixItems, items, minItems = 0 } = node;
  const patterns = Object.keys(patternProperties ?? {}).length;
  const closed = node.additionalProperties === false || node.unevaluatedProperties === false;
  if (patterns > 1 || (patterns === 1 && !(closed && Object.keys(properties ?? {}).length === 0))) {
    throw new Error(
      `${at}/patternProperties: kubb reads this wrongly unless the object has one pattern, names no properties and allows no other keys, which looseObjects would allow`,
    );
  }
  if (!isList(prefixItems)) {
    if (items !== false) return;
    throw new Error(
      `${at}/items: kubb reads false without prefixItems as a list of anything. Write "maxItems": 0 for an empty list.`,
    );
  }
  const { length } = prefixItems;
  if (minItems !== length || (node.maxItems ?? length) !== length) {
    throw new Error(
      `${at}/prefixItems: kubb reads each entry as required and ignores other lengths. Set minItems to ${length}, and leave out maxItems or set it to ${length}.`,
    );
  }
}

/**
 * Returns `schema`, one JSON Schema file, as an OpenAPI 3.1 document. Each
 * `$defs` entry, each anchored schema and the top-level schema becomes a
 * component. It throws, naming the place in the file, for a ref it cannot
 * resolve, for two components that would share a file name, for a schema that
 * kubb would misread and, with `looseObjects`, for a union that opening would
 * break.
 */
export function wrap(schema: Json, { root, looseObjects = false }: WrapOptions): JsonObject {
  if (!isObject(schema)) throw new Error("#: the file holds no schema object");
  const { $defs, $schema, ...top } = schema;
  const definitions = isObject($defs) ? Object.entries($defs) : [];

  // Kubb names a file after its component in camel case, and macOS and
  // Windows ignore the case of a file name.
  const names = new Map<string, string>();
  const claim = (component: string, at: string) => {
    const file = component.replace(/[^\p{L}\p{N}]/gu, "").toLowerCase();
    const holder = names.get(file);
    if (holder !== undefined) {
      throw new Error(`${at}: the component name "${component}" collides with "${holder}"`);
    }
    names.set(file, component);
  };

  const targets = new Map<string, Target>();
  const anchored = new Map<Json, string>();
  const nameAnchor = (node: Json, at: string, component?: string) => {
    if (!isObject(node)) return;
    if (typeof node.$anchor === "string") {
      const ref = `#${node.$anchor}`;
      if (targets.has(ref)) throw new Error(`${at}: the anchor "${node.$anchor}" is given twice`);
      const name = component ?? pascal(node.$anchor);
      if (component === undefined) {
        claim(name, at);
        anchored.set(node, name);
      }
      targets.set(ref, { component: name, schema: node });
    }
    mapSchemas(node, at, (child, here) => {
      nameAnchor(child, here);
      return child;
    });
  };

  claim(root, "#");
  targets.set("#", { component: root, schema: top });
  for (const [name, definition] of definitions) {
    const ref = `#/$defs/${step(name)}`;
    claim(name, ref);
    if (!isObject(definition) && typeof definition !== "boolean") continue;
    const target = { component: name, schema: definition };
    targets.set(ref, target);
    targets.set(encodeURI(ref), target);
  }
  nameAnchor(top, "#", root);
  for (const [name, definition] of definitions) {
    nameAnchor(definition, `#/$defs/${step(name)}`, name);
  }

  const components = new Map<string, Json>();
  const refTo = (component: string) => ({ $ref: `#/components/schemas/${step(component)}` });

  const rewrite = (node: Json, at: string): Json => {
    if (!isObject(node)) return node;
    if ("$dynamicRef" in node) throw new Error(`${at}: $dynamicRef is not supported`);
    if (looseObjects) refuseOverlap(node, at, targets);
    const { $anchor, default: dropped, description, ...kept } = mapSchemas(node, at, place);
    const { oneOf = [], ...others } = kept;
    const united = unitesNull(node, targets) ? { ...others, anyOf: oneOf } : kept;
    const opened = looseObjects ? open(united) : united;
    refuseMisread(opened, at);
    const read = splitTypes(foldConstants(opened));
    if (typeof read.$ref !== "string") return read;
    const target = targets.get(read.$ref);
    if (target === undefined) {
      throw new Error(
        `${at}: the $ref "${read.$ref}" names no schema in this file. A ref is "#", "#/$defs/<name>" or "#<anchor>".`,
      );
    }
    return { ...read, ...refTo(target.component) };
  };

  /** Rewrites a schema inside another, and moves an anchored one to a component. */
  const place = (node: Json, at: string): Json => {
    const component = anchored.get(node);
    if (component === undefined) return rewrite(node, at);
    components.set(component, rewrite(node, at));
    return refTo(component);
  };

  for (const [name, definition] of definitions) {
    components.set(name, rewrite(definition, `#/$defs/${step(name)}`));
  }
  components.set(root, rewrite(top, "#"));

  return {
    openapi: "3.1.0",
    info: { title: root, version: "0.0.0" },
    paths: {},
    components: { schemas: Object.fromEntries(components) },
  };
}
