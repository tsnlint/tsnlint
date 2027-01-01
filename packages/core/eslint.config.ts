import { defineConfig } from "eslint/config"

import * as lint from "@tsnlint/common-eslint-config"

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
  lint.markdown(),
  lint.yaml(),
  lint.prettier,
])

// Oxlint runs the rules it implements (oxlint.config.ts, from these layers); ESLint the rest.
export default await lint.withoutOxlintRules(layers)
