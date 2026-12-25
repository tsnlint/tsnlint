# @tsnlint/common-tsnlint

The workspace's generic lint rules on TypeScript 7: a rule set that
[`@tsnlint/core`](../tsnlint) runs, named `workspace`, as the lint config's ESLint plugin
is. Not published: the workspace's packages borrow from it as from the other common- packages. It
fits the shape of a rule set tsnlint runs (`src/rules/ruleSet.ts`) and imports nothing of tsnlint,
which knows nothing of it either. Until 2026-12-25 it was the lint config's, and held the host too.

```ts
// tsnlint.config.ts
import { generic } from "@tsnlint/common-tsnlint/rules"

const ruleSets = Object.freeze([generic(import.meta.dirname, { componentModules: true })])
export default ruleSets
```

`generic(root, options)` takes what a package's eslint.config.ts gives the lint config's
`imports()` (`componentModules`, `files`) and `typescript()` (`typescriptFiles`):

- **no-restricted-paths**: import-x/no-restricted-paths (4.18.1) ported, over the zones `imports()`
  had (`src/rules/zones.ts`); an import is resolved by the program TypeScript built, a file it does
  not resolve (a stylesheet) as the path it names.
- **immutable-data**: eslint-plugin-functional's (10.0.1) ported for the options `typescript()`
  gave it (`LIBRARY_TYPES`, `PROCESS_FACILITIES`), its types asked only of what would be reported.

Both are off in the lint config's ESLint layers, which take their default file globs (`SOURCES`,
`TYPESCRIPT`) and the module folders `imports()` zones from here, so the layers and these rules
judge the same files by the same zones.

It lints itself with the lint config imported by path (`eslint.config.ts`, `oxlint.config.ts`):
the lint config depends on it, so a dependency back would be a cycle.
