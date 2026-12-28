// The rules on TypeScript 7 tsnlint judges itself by, with its own command in its lint
// (bin/tsnlint.js): the example rule set (example/rules.ts), built with @tsnlint/config as a rule
// set of anyone's is, so the repository's lint runs tsnlint over a real package.
import { example } from "./example/rules.ts"

/** Its rule sets. */
const ruleSets = Object.freeze([example(import.meta.dirname)])

export default ruleSets
