// The repository's ESLint: its recommended rules and typescript-eslint's strict, type-checked ones
// for every package (typescript-eslint reads TypeScript 6's program; the packages type-check with
// TypeScript 7). JavaScript files, which no tsconfig.json holds, without the type-checked rules.
import js from "@eslint/js"
import { defineConfig } from "eslint/config"
import globals from "globals"
import tseslint from "typescript-eslint"

export default defineConfig([
  { ignores: ["**/dist/", "**/node_modules/", "**/coverage/"] },
  js.configs.recommended,
  tseslint.configs.strictTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      globals: globals.node,
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      // Read-only lists written `ReadonlyArray<T>` throughout, a mutable one `T[]`.
      "@typescript-eslint/array-type": ["error", { default: "generic" }],
      // node:test's test() and describe() run what they are given whether or not they are awaited.
      "@typescript-eslint/no-floating-promises": [
        "error",
        {
          allowForKnownSafeCalls: [
            { from: "package", package: "node:test", name: ["test", "describe", "it", "suite"] },
          ],
        },
      ],
    },
  },
  { files: ["**/*.js"], extends: [tseslint.configs.disableTypeChecked] },
])
