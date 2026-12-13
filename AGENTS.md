# Working on crumbkit-ui

crumbkit-ui is one package, `@crumbkit/ui`, with no pnpm workspace, because
consumers install it from a git tag, which cannot resolve `workspace:*`.
`src/address.ts`, `src/table.ts` and `src/a11y.ts` hold state, rules and
words with no DOM, network or framework. `src/react.ts` binds them to React
as props. The rules are typescript-standards' base profile
([typescript-standards.toml](typescript-standards.toml)).

Before every push, run `pnpm run fix` and the `pnpm` steps of the `lane` job
in [.github/workflows/ci.yml](.github/workflows/ci.yml).

- Write the test first, named as a sentence (BASE-18, BASE-24).
- Pin every dependency to an exact version (BASE-13).
- `pnpm run typecheck` also checks the core modules with
  `tsconfig.core.json`, which has no DOM lib.
- Commit the `dist/` that `pnpm run build` writes with each source change,
  Dependabot's TypeScript updates included. The `bundle` step fails when
  `dist/` differs from a fresh build.
- A new subpath needs an `exports` entry in `package.json`, a file in
  `tsconfig.build.json` (and `tsconfig.core.json` if core) and a
  `knip.json` entry.

Releases follow [RELEASING.md](RELEASING.md).

## Writing

Use plain declarative sentences with a named subject, and no "not X but
Y", fragments, metaphors or flourishes. A stated limit says what it
counts and what happens when it is hit. Commit messages describe changed
behaviour.
