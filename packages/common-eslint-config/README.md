# @tsnlint/common-eslint-config

The lint rules every TypeScript project of this workspace uses, defined once (`src/index.ts`, which
Node runs as it is). Private: not published. A package's `eslint.config.ts` composes the layers it
needs (`strict`, `javascript()`, `typescript(root)`, `react()`, `imports(root)`, `node()`,
`browser()`, `tests()`, `json()`, `prettier`, …) and adds only what is its own.

A package's `lint` is two runs:

- `oxlint` (`oxlint.config.ts`): the rules Oxlint implements, converted from the ESLint layers.
  Silence one with `oxlint-disable-next-line <rule> -- <why>`.
- `eslint`: the rest. Silence one with `eslint-disable-next-line <rule> -- <why>`.

`@tsnlint/core`'s lint runs a third, its own `tsnlint` over its example rule set
(`packages/core/example/`).

The layers' default file globs (`SOURCES`, `TYPESCRIPT`) and the zones `imports()` gives
`import-x/no-restricted-paths` (`src/zones.ts`: each folder of `src/modules/` reached through its
`index.ts`, and an app's layers with `componentModules`) are this package's own: the workspace's
conventions, not tsnlint's. From 2026-12-25 to 2026-12-28 that rule and `functional/immutable-data`
ran on TypeScript 7 as a port; ESLint judges both again, with the same options.

Findings older than the rules are in `eslint-suppressions.json`, which should only shrink: after
fixing one, run ESLint with `--prune-suppressions`.

The workspace's own rules are prefixed `workspace/`:

## no-module-state

A module holds constants alone: see `src/state.ts`.

## no-foreign-mutation

Only a class's own members change its instances: see `src/state.ts`.

## component-view-name

A component file's view is named after the file: see `src/component.ts`.
