// The files a rule judges unless it names its own, as ESLint's `files` globs from the rule set's
// root: every source file, and the TypeScript ones.

/** Every JavaScript and TypeScript source file: a rule's `files` when it names none. */
export const SOURCES: ReadonlyArray<string> = Object.freeze([
  "**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}",
])

/** The TypeScript files alone. */
export const TYPESCRIPT: ReadonlyArray<string> = Object.freeze(["**/*.{ts,mts,cts,tsx}"])
