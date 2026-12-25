# @tsnlint/common-eslint-config

The lint rules every TypeScript project of this workspace uses, defined once (`src/index.ts`, which
Node runs as it is). Private: not published. A package's `eslint.config.ts` composes the layers it
needs (`strict`, `javascript()`, `typescript(root)`, `react()`, `imports(root)`, `node()`,
`browser()`, `tests()`, `json()`, `prettier`, …) and adds only what is its own.

A package's `lint` is three runs:

- `oxlint` (`oxlint.config.ts`): the rules Oxlint implements, converted from the ESLint layers.
  Silence one with `oxlint-disable-next-line <rule> -- <why>`.
- `eslint`: the rest. Silence one with `eslint-disable-next-line <rule> -- <why>`.
- `tsnlint` (`tsnlint.config.ts`): `no-restricted-paths` and `immutable-data` on
  TypeScript 7. Silence one with `tsnlint-disable-next-line <rule> -- <why>`.

`tsnlint` is [`@tsnlint/core`](../tsnlint)'s command, and those two rules are
[`@tsnlint/common-tsnlint`](../common-tsnlint)'s (this package's until 2026-12-25):
TypeScript 7 infrastructure, not ESLint config. Both rules are off in these layers, which take
their default file globs (`SOURCES`, `TYPESCRIPT`) and the module folders `imports()` zones from
common-tsnlint, so the layers and the generic rules judge the same files by the same zones. A
package whose lint runs `tsnlint` lists both in its `devDependencies`.

Findings older than the rules are in `eslint-suppressions.json` and `tsnlint-suppressions.json`,
which should only shrink: after fixing one, run the tool with `--prune-suppressions`.

The workspace's own rules are prefixed `workspace/`:

## no-module-state

A module holds constants alone: see `src/state.ts`.

## no-foreign-mutation

Only a class's own members change its instances: see `src/state.ts`.

## component-view-name

A component file's view is named after the file: see `src/component.ts`.
