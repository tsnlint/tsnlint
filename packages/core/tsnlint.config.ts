// The rules on TypeScript 7 tsnlint judges itself by, with its own command in its lint
// (bin/tsnlint.js): the generic ones, from their sources by path, as common-tsnlint runs tsnlint in
// its own lint and a dependency on it here would be a cycle.
// eslint-disable-next-line no-restricted-imports, import-x/no-relative-packages -- common-tsnlint runs tsnlint in its lint, so a dependency on it would be a cycle
import { generic } from "../common-tsnlint/src/rules/index.ts"

/** Its rule sets. */
const ruleSets = Object.freeze([generic(import.meta.dirname)])

export default ruleSets
