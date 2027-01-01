// The package's ESLint layers: the tsconfig presets (JSON with comments, as TypeScript reads them)
// and the README, the lint config's by path: the lint config depends on this package (its own
// tsconfig), so a dependency back would be a cycle.
import { defineConfig } from "eslint/config"

// eslint-disable-next-line no-restricted-imports, import-x/no-relative-packages -- the lint config depends on this package, so a dependency back would be a cycle
import * as lint from "../common-eslint-config/src/index.ts"

export default defineConfig([
  lint.strict,
  // The presets, which TypeScript reads with comments; package.json strict JSON.
  lint.json(["**/*.json"], ["{base,browser,effect,node,vscode-extension}.json"]),
  lint.markdown(),
  lint.prettier,
])
