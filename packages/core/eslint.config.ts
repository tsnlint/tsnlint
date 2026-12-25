// The package's ESLint layers, the workspace's lint config's, imported from its sources by path:
// the lint config depends on @tsnlint/common-tsnlint, whose lint runs tsnlint, so a
// dependency on it here would be a cycle.
import { defineConfig } from "eslint/config"

// eslint-disable-next-line no-restricted-imports, import-x/no-relative-packages -- the lint config leads back to this package (common-tsnlint runs tsnlint), so a dependency on it would be a cycle
import * as lint from "../common-eslint-config/src/index.ts"

export const layers = defineConfig([
  // The published JavaScript (tsconfig.build.json), built, not written.
  { ignores: ["dist/"] },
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
