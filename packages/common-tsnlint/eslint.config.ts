// The package's ESLint layers, the workspace's lint config's, imported from its sources by path
// (2026-12-25): the lint config depends on this package (its file globs and module folders,
// rules/), so this one lists it as no dependency, which would make the two a cycle.
import { defineConfig } from "eslint/config"

// eslint-disable-next-line no-restricted-imports, import-x/no-relative-packages -- the lint config depends on this package, so a dependency back would be a cycle
import * as lint from "../common-eslint-config/src/index.ts"

export const layers = defineConfig([
  lint.strict,
  lint.javascript(),
  lint.typescript(import.meta.dirname),
  lint.imports(import.meta.dirname),
  lint.node(),
  lint.nodeTests(),
  lint.json(),
  lint.prettier,
])

// Oxlint runs the rules it implements (oxlint.config.ts, from these layers); ESLint the rest.
export default await lint.withoutOxlintRules(layers)
