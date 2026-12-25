// The rules on TypeScript 7 this package is judged by, in its lint (tsnlint), the editor
// (tsgo-link) and Claude Code's relay: its own generic rules (no-restricted-paths,
// immutable-data), with what its eslint.config.ts gives the imports and typescript layers.
import { generic } from "./src/rules/index.ts"

/** Its rule sets. */
const ruleSets = Object.freeze([generic(import.meta.dirname)])

export default ruleSets
