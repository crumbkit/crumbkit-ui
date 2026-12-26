# Changelog

This file records the notable changes to `@crumbkit/ui`. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the package
follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.0]

Raise your kubb pins and run `kubb generate` once after the update, because the
generated files change.

### Changed

- `@crumbkit/ui/kubb` writes the examples and titles of the JSON Schema as
  comments in the generated code, so a generated schema holds no examples at
  run time. A consumer raises its kubb pins to the versions in the README and
  runs `kubb generate` again.

## [0.2.1]

Run `kubb generate` once after the update, because the generated files change.

### Changed

- `@crumbkit/ui/kubb` writes no descriptions into the generated files, so a
  page loads less code. `.description` of a generated schema is now undefined.
  No known consumer reads it.

### Fixed

- A union of one schema and null, such as a nullable `$ref`, becomes that
  schema with `.nullable()`. An error now names the full path of a fault
  inside it. A `oneOf` keeps its union unless the other member surely refuses
  null, because null that matches both members is invalid.
- `looseObjects` accepts an `anyOf` whose earlier member names every key of the
  later one, such as `{ path, line? }` before `{ path }`. It refused these.
- The README says that `looseObjects` refuses every `patternProperties`.

## [0.2.0]

### Added

- `@crumbkit/ui/kubb` generates zod schemas from a JSON Schema file with
  `wireTypes`, an entry for `kubb.config.ts`. It rewrites the schemas that
  kubb would misread. It refuses unresolved refs, name collisions, and the
  maps, empty lists and tuples that kubb misreads, and names the place.
  `looseObjects` makes the generated objects accept and drop unknown keys, and
  refuses a `oneOf` or `anyOf` that this would break. The subpath needs
  `kubb`, `@kubb/adapter-oas` and `@kubb/parser-ts` 5.37.0 and
  `@kubb/plugin-zod` 5.13.11, which are optional peer dependencies.

## [0.1.0]

### Added

- `@crumbkit/ui/address` reads filter state from a page's query string and
  writes it back with `defineAddress` and the field kinds `oneOf`, `manyOf`,
  `text` and `id`. A field the address lacks, names twice or gives an unknown
  value takes its default, and `format` leaves defaults out.
- `@crumbkit/ui/table` filters, sorts and groups rows with `filterRows`,
  `sortRows`, `nextSort`, `groupRows` and `rollUp`.
- `@crumbkit/ui/a11y` gives the grid keyboard model `gridMove`, `ariaSort`,
  and the count phrases `counted` and `shownPhrase`.
- `@crumbkit/ui/react` binds them to React with `useAddressState`,
  `useSortHeader`, `usePressed`, `useGrid` and `useFocusReturn`, which return
  props and render nothing.

[0.3.0]: https://github.com/crumbkit/crumbkit-ui/releases/tag/v0.3.0
[0.2.1]: https://github.com/crumbkit/crumbkit-ui/releases/tag/v0.2.1
[0.2.0]: https://github.com/crumbkit/crumbkit-ui/releases/tag/v0.2.0
[0.1.0]: https://github.com/crumbkit/crumbkit-ui/releases/tag/v0.1.0
