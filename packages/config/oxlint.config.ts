// Oxlint's share of the package's ESLint layers (@tsnlint/common-eslint-config): every rule it
// implements with ESLint's findings, converted only when what it is made of changed and kept in
// node_modules/.cache/oxlint.json.
import { cachedOxlint } from "@tsnlint/common-eslint-config/oxlint-run"

export default await cachedOxlint(import.meta.dirname)
