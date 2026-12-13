# Releasing crumbkit-ui

Consumers install `@crumbkit/ui` from a git tag, so a release is a tag on
`main`.

1. Add the version's entry to `CHANGELOG.md` and set `version` in
   `package.json`, in a pull request whose CI passes.
2. After it merges, tag the merge commit on `main` as `v<version>` once CI
   on `main` passes, and push the tag.
3. A tag never moves. A bad release is fixed by the next patch version,
   such as `v0.1.1`.
