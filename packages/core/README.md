# @tsnlint/core

Lint rules on TypeScript 7 with ESLint's semantics, run on TypeScript 7's own API
(`@typescript/native`) rather than in ESLint. A rule reads the whole program the type checker
built: the types of anything, what an import resolves to, every file at once. tsnlint is the
runtime alone; the rules come in rule sets, which a `tsnlint.config.ts` names, as an
`eslint.config.ts` names plugins.

```sh
pnpm add -D @tsnlint/core @typescript/native@npm:typescript@~7.1.2 effect
```

```jsonc
// package.json
"scripts": { "lint": "eslint . && tsnlint" }
```

## Configuration

A file is judged by the rule sets of the `tsnlint.config.ts` nearest above it: its own folder's,
else its parent's, and so on, as ESLint takes a file's nearest config. A file with none above it is
judged by none. The default export is a list of rule sets:

```ts
// tsnlint.config.ts
import { rules } from "some-rule-set"
import { local } from "./lint/local.ts"

const ruleSets = Object.freeze([rules, local(import.meta.dirname)])
export default ruleSets
```

A rule set needs nothing of tsnlint: its shape is defined by
[`@tsnlint/config`](https://github.com/tsnlint/tsnlint/tree/main/packages/config), which this
package re-exports (`RuleSet`, `RuleSetOptions`, `RuleSetAnalysis`, `RuleFinding`, `Trees`):

```ts
interface RuleSet {
  /** Its rules' prefix, as ESLint names a plugin's: findings are named `<name>/<rule>`. */
  readonly name: string
  readonly analysis: (project: Project, options: RuleSetOptions) => Promise<RuleSetAnalysis>
}
```

`analysis` receives a project of TypeScript 7's API and answers a file's findings (`findingsIn`,
the editor's, asked lazily) or those of every file kept (`findings`, the command line's).
`@tsnlint/config`'s `ruleSet()` builds one from rules, each a judge of a file and the globs it
judges; its README shows how to build and publish a `tsnlint-config` of your own.
[`example/rules.ts`](https://github.com/tsnlint/tsnlint/tree/main/packages/core/example/rules.ts)
is a small one, which tsnlint judges itself by.

A config may import the workspace's own packages by name. Where those resolve to their sources only
under an export condition of the workspace's (`"exports": { "my-source": "./src/index.ts", … }`),
the workspace's root `package.json` names the conditions, and every config inside it is loaded with
them:

```json
"tsnlint": { "conditions": ["my-source"] }
```

## Settling findings

As ESLint settles its own, alike for every rule set:

- **Directives.** `// tsnlint-disable-next-line <rule>, <rule> -- why` silences those rules on the
  next line that holds code (lines holding only a comment are passed over, so it stacks with a
  `// @ts-expect-error`). `/* tsnlint-disable <rule> -- why */`, before any code, silences them in
  the whole file. A directive silencing nothing is reported (`tsnlint/unused-directive`).
- **Rules off for some files.** A package's `package.json` turns rules off by glob, as an ESLint
  config's files-scoped block does:

  ```json
  "tsnlint": { "off": [{ "files": ["src/**/*.test.ts"], "rules": ["my-rules/some-rule"] }] }
  ```

- **Bulk suppressions.** `tsnlint-suppressions.json`, beside the package's
  `eslint-suppressions.json` and in its format and rules: `tsnlint --suppress-all`,
  `--suppress-rule <rule>`, `--prune-suppressions`. An entry nothing uses fails the run (exit code 2) unless `--pass-on-unpruned-suppressions`.

## The command line

```text
tsnlint [--suppress-all | --suppress-rule RULE... | --prune-suppressions]
        [--pass-on-unpruned-suppressions] [tsconfig.json]
tsnlint --lsp
```

Run from a package's folder, it opens every project its `tsconfig.json` lists in `references` (or
that one, listing none) in one session of TypeScript 7's API, judges the package's own files, and
prints the findings as ESLint does: exit code 1 on a finding. It type-checks nothing; that is
`tsc -b`'s.

The TypeScript 7 it runs is, in order: the executable `TSNLINT_TSC` names; a project's own build
linked at `node_modules/.typescript7/tsc`, the nearest above the package (where a project patches
TypeScript 7, as Effect's language service does, for its editor and type checks alike); else the
one `@typescript/native` bundles.

## In an editor

In VS Code, the [tsnlint extension](https://github.com/tsnlint/tsnlint/tree/main/packages/vscode)
shows the findings as you type. It runs the package's own tsnlint as `tsnlint --lsp`.

`tsnlint --lsp` is a language server on stdin and stdout, in a process of its own, for any editor. It
answers `textDocument/diagnostic` (pull diagnostics) with a file's findings, the information rules'
too, which only an editor shows. The program it judges is held by one of two TypeScript 7 servers:

- **one it starts**, by default, found as the command line finds its own. It is sent the editor's
  documents as they change, so unsaved text is judged. Its type errors are not passed on.
- **the editor's own**, for a client that initializes with
  `"initializationOptions": { "session": "client" }`, so there is no second one. The client asks its
  server for an API session (`custom/initializeAPISession`) and hands over the pipe with the request
  `tsnlint/session`, `{ "pipe": "…" }`, again each time that server restarts. It asks for a file's
  findings once its server has read the edit, by answering for the file, say: no diagnostics are
  advertised to it, as asked for sooner they would be the older text's.

A request may carry the file's `text` beside its `textDocument`, an addition to the protocol for a
client that knows a file's text before its TypeScript server does: the file is judged as reading it.

A running server reads a changed `tsnlint.config.ts` again, but keeps the modules it imports as it
first loaded them: restart it after changing a rule's source.

The host both run is this package's API too: `connect(pipe, { info })` judges the snapshots of a
TypeScript 7 language server over an API session on it.
