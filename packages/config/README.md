# @tsnlint/config

What a rule set for [tsnlint](https://github.com/tsnlint/tsnlint/tree/main/packages/core) is built
with, and no rules: the shape tsnlint runs, a builder that does what every rule set does alike, and
the default file globs. Write your own rules on it and publish them as your own `tsnlint-config`,
under your own name; a project's `tsnlint.config.ts` names them.

```sh
pnpm add @tsnlint/config @typescript/native@npm:typescript@~7.1.2 effect
```

`@typescript/native` (TypeScript 7's API) and `effect` are peer dependencies, the ones
`@tsnlint/core` runs with.

## A rule set

```ts
// src/index.ts of my-tsnlint-config
import { isDebuggerStatement, type Node } from "@typescript/native/ast"
import { findingAt, ruleSet, TYPESCRIPT, type Judge, type RuleSet } from "@tsnlint/config"

/** Every `debugger` statement in `node` and below it. */
const debuggers = (node: Node): ReadonlyArray<Node> => [
  ...(isDebuggerStatement(node) ? [node] : []),
  ...[...node.childrenIter()].flatMap(debuggers),
]

const noDebugger: Judge = (file) =>
  debuggers(file).map((one) => findingAt(file, one, "no-debugger", "Remove the debugger."))

/** My rules, for the package at `root`. */
export const mine = (root: string): RuleSet =>
  ruleSet({
    name: "mine",
    root,
    rules: [
      { files: TYPESCRIPT, ignores: ["**/*.test.ts"], judge: () => noDebugger },
    ],
  })
```

```ts
// tsnlint.config.ts of a project using it
import { mine } from "my-tsnlint-config"

export default Object.freeze([mine(import.meta.dirname)])
```

Its findings are named `mine/no-debugger`, and silenced, turned off for some files and suppressed
as tsnlint does for every rule set (`// tsnlint-disable-next-line mine/no-debugger -- why`).

A rule that asks types gets them from the project: `judge` is called once a snapshot with it, and
the judge it returns is asked for each file the rule judges.
[`packages/core/example/rules.ts`](https://github.com/tsnlint/tsnlint/tree/main/packages/core/example/rules.ts)
is such a rule, `await-thenable`, with a test that runs it through `@tsnlint/core`.

## API

### `ruleSet({ name, root, rules })`

Builds a `RuleSet`, the shape tsnlint runs.

- `name`: the prefix its rules are named by, as ESLint names a plugin's: `<name>/<rule>`.
- `root`: the folder the rules' globs are matched from, as an ESLint config's are from its own
  folder. A `tsnlint.config.ts` passes `import.meta.dirname`.
- `rules`: each one a `Rule`:
  - `files`: the globs of the files it judges, from `root`. `SOURCES` when unset.
  - `ignores`: the globs of the files among those it leaves alone.
  - `information`: `true` for a rule whose findings are information, which only an editor shows:
    it judges only when the host asks for information (`tsnlint --lsp`, not the command line), and
    its findings come marked as information.
  - `judge(project, options)`: makes the rule's `Judge` for one snapshot of a project, sync or
    async. `project` is TypeScript 7's (`@typescript/native/async`): its `checker` answers types,
    its `program` the files and what an import resolves to. `options` holds the package's folder
    (`cwd`), the syntax trees the host keeps (`trees`) and `info`.

A `Judge` takes a file's syntax tree and gives its findings, sync or async. Each finding names its
rule by the rule's own name, without the set's, so one judge may give the findings of several rules
(a single walk of a file for each).

The builder does the rest: it matches each file against each rule's globs before reading it,
reuses the syntax trees the host keeps across snapshots (reading one it does not hold from the
program, and keeping it), reads no tree of a file no rule judges, and gathers the findings of one
file (the editor's, as it is shown) or of every file the host keeps (the command line's).

### `findingAt(file, node, rule, message)`

A finding of `rule` spanning `node`, from its first token to its end.

### `SOURCES`, `TYPESCRIPT`

The default globs: every JavaScript and TypeScript source file
(`**/*.{js,mjs,cjs,jsx,ts,mts,cts,tsx}`), and the TypeScript ones (`**/*.{ts,mts,cts,tsx}`).

### Types

`RuleSet`, `RuleSetOptions`, `RuleSetAnalysis`, `RuleFinding` and `Trees`: the shape tsnlint runs,
defined here and re-exported by `@tsnlint/core`. A rule set written without the builder only has to
fit `RuleSet`. `Rule`, `Judge` and `RuleSetDefinition` are the builder's.

## Publishing your own tsnlint-config

1. Make a package under your own name or scope (`@you/tsnlint-config`) that depends on
   `@tsnlint/config`, with `@typescript/native` and `effect` as peer dependencies at the ranges
   above.
2. Export a function per rule set taking the project's `root`, as `mine(root)` above, and let the
   project pass options the same way when your rules have any.
3. Ship JavaScript and declarations: Node strips no types under `node_modules`, so a
   `tsnlint.config.ts` cannot import TypeScript sources from an installed package. To have your
   own workspace's configs load your sources instead, export them under a condition of your own
   (`"exports": { ".": { "my-source": "./src/index.ts", "types": …, "default": … } }`) and name it
   in the workspace's root `package.json`, `"tsnlint": { "conditions": ["my-source"] }`.
4. Test your rules through `@tsnlint/core` as a dev dependency, as `packages/core/example/` does:
   load a fixture's `tsnlint.config.ts` with `ruleSetsOf`, judge it over a session of TypeScript
   7's API with `judging`, or run the `tsnlint` command on it.

To let others build on your rules, export the `Rule` objects too: another tsnlint-config can put
them in a rule set of its own, beside its own rules. A project's `tsnlint.config.ts` may also name
several rule sets side by side.

## Licence

MIT, see [LICENSE.md](LICENSE.md).
