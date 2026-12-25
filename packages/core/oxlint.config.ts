// Oxlint's share of the package's ESLint layers (the lint config's, by path, as eslint.config.ts
// imports them): every rule it implements with ESLint's findings, converted only when what it is
// made of changed and kept in node_modules/.cache/oxlint.json.
// eslint-disable-next-line no-restricted-imports, import-x/no-relative-packages -- the lint config leads back to this package (common-tsnlint runs tsnlint), so a dependency on it would be a cycle
import { cachedOxlint } from "../common-eslint-config/src/oxlintRun.ts"

export default await cachedOxlint(import.meta.dirname)
