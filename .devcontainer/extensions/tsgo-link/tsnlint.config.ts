// The rules on TypeScript 7 this package is judged by, which tsnlint runs on it in its lint, the
// editor (tsgo-link) and Claude Code's relay: common-tsnlint's generic rules (no-restricted-paths,
// immutable-data), with what its eslint.config.ts gives the imports and typescript layers.
import { generic } from "@tsnlint/common-tsnlint/rules"

/** Its rule sets. */
const ruleSets = Object.freeze([generic(import.meta.dirname)])

export default ruleSets
