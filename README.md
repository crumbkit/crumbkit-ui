# crumbkit-ui

Headless TypeScript building blocks shared by crumbkit's web front ends:

- filter state held in the page address
- table grouping and sorting
- accessibility helpers
- React hooks over each of these, which return props and render nothing
- a [kubb](https://kubb.dev) preset that generates zod schemas from a JSON
  Schema file

The package is `@crumbkit/ui`. It stores nothing and calls no network, and
it renders no element and ships no styles.

## Install

The package is not on the npm registry. A consumer installs a release tag
from GitHub, and its lockfile records the tag's commit:

```sh
pnpm add github:crumbkit/crumbkit-ui#v0.3.0
```

The tag carries the built ESM and type declarations in `dist/`, so the
install runs no build and needs no `allowBuilds` entry. The `react` subpath
needs React 19 as a peer dependency, and the `kubb` subpath needs kubb's
packages (see [Wire types](#wire-types)). The other subpaths need nothing.

## Subpaths

| Import                 | What it holds                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@crumbkit/ui/address` | `defineAddress` and the field kinds `oneOf`, `manyOf`, `text` and `id`. A codec's `parse` reads a query string into values, giving a field its default when the address lacks it, names it twice or holds a value it does not know. Its `format` writes the values back, leaving defaults out and writing the fields in the order they were defined, except that a key that is a number, such as `2`, comes first. |
| `@crumbkit/ui/table`   | `Direction`, `Sort`, `filterRows`, `sortRows`, `nextSort`, `groupRows` and `rollUp`. `sortRows` is stable and puts a row with no value last in either direction. Each sort key returns numbers or text for every row, never a mix, and never NaN. `groupRows` groups one level deep, lists a row under each group it belongs to and counts it once in the total.                                                   |
| `@crumbkit/ui/a11y`    | `KeyPress`, `gridMove`, `ariaSort`, `counted` and `shownPhrase`. `gridMove` gives the cell that an arrow, Home, End, or Ctrl or Command with Home or End moves to, and stays on the edge cell at an edge.                                                                                                                                                                                                          |
| `@crumbkit/ui/react`   | `useAddressState`, `useSortHeader`, `usePressed`, `useGrid` and `useFocusReturn`. Each returns values and prop getters, such as the `aria-sort` of a header, the `aria-pressed` of a chip and the `tabIndex` of a grid cell.                                                                                                                                                                                       |
| `@crumbkit/ui/kubb`    | `wireTypes` and the type of its options, `WireTypes`. It returns a kubb config entry that writes one zod schema per type of a JSON Schema file. Only this subpath needs Node.                                                                                                                                                                                                                                      |

`address`, `table` and `a11y` type-check with no DOM, so they run under any
front end and in Node.

## Example

```ts
import { defineAddress, manyOf, oneOf, text } from "@crumbkit/ui/address";
import { useAddressState } from "@crumbkit/ui/react";

const filters = defineAddress({
  view: oneOf(["rules", "repositories"], "rules"),
  state: manyOf(["fail", "warn", "pass"]),
  q: text(),
});

// In a component, with the router's search string and navigate function:
const [value, change] = useAddressState(filters, { search, navigate });
change({ state: ["fail"] }); // navigates to "?state=fail"
```

## Wire types

`wireTypes` generates the zod schemas of the JSON documents that a front end
reads. Install the preset's peer dependencies at these exact versions, and
zod 4.2 or later:

```sh
pnpm add --save-dev --save-exact kubb@5.41.7 @kubb/adapter-oas@5.41.7 \
  @kubb/parser-ts@5.41.7 @kubb/plugin-zod@5.14.2
```

Give each JSON Schema file one entry in `kubb.config.ts`:

```ts
import { wireTypes } from "@crumbkit/ui/kubb";
import { defineConfig } from "kubb";

export default defineConfig([
  wireTypes({
    schema: "schemas/library-shelf.json",
    root: "Shelf", // the top-level type, so shelfSchema.ts exports shelfSchema
    output: "src/api/generated/shelf",
    importPath: "../../zod.ts", // a module that exports z, which each generated file imports
  }),
]);
```

`kubb generate --no-lockfile` writes the files. With `--check` it writes
nothing and exits with 1 when a file is edited, missing or stale. Paths start
at the folder where kubb runs.

- **Kubb deletes every other file in `output`.** Give each entry a folder of
  its own that holds nothing else.
- Generated objects reject a key the schema forbids. `looseObjects: true`
  makes them accept and drop it. `wireTypes` then refuses a `oneOf` where one
  member would accept another member's documents, and an `anyOf` where a member
  would accept a later member's documents and drop its keys. A required tag
  field with a constant of its own in each member keeps them apart.
- `wireTypes` refuses three schemas that kubb misreads: `items: false` without
  `prefixItems`; a tuple whose `minItems` or `maxItems` differs from its number
  of `prefixItems`; and `patternProperties`, unless the object has one pattern,
  names no properties and allows no other keys. With `looseObjects`,
  `wireTypes` refuses every `patternProperties`, because opening the object
  lets it take other keys.
- The generated schemas hold no `description`. Examples and titles from the
  JSON Schema become comments, so a schema holds no examples at run time. A
  union of one schema and null becomes that schema with `.nullable()`, so an
  error names the full path of a fault inside it. A `oneOf` keeps its union
  unless the other member surely refuses null.
- `wireTypes` does not refuse two other schemas. Kubb ignores a `required` key
  that `properties` does not name. An object that the schema itself leaves open
  drops the keys it does not name, so list it after the larger members of an
  `anyOf`.
- A `$ref` names the file itself (`#`), a `$defs` entry (`#/$defs/Book`) or an
  anchor (`#book`). `wireTypes` refuses any other, and two types whose names
  differ only in case or punctuation.
- Kubb exits with 1 when `wireTypes` refuses a schema, prints the file, the
  place in it and the reason, and changes no file.
- Importing the subpath sets `KUBB_DISABLE_TELEMETRY=1`. Outside CI, kubb may
  still ask npm for its latest version.

- If the project runs knip, list `kubb.config.ts` and the generated folders in
  its `entry`. Otherwise knip reports them as unused.

## Licence

crumbkit-ui is licensed under either of the [MIT licence](LICENSE-MIT) or the
[Apache License 2.0](LICENSE-APACHE), at your option.
