# tsnlint for VS Code

Shows [tsnlint](https://github.com/tsnlint/tsnlint)'s findings, lint rules on TypeScript 7, as you
type: what a package's own `tsnlint` fails on, by the version it has installed.

Install it from the `.vsix` of a [`vscode-v*` release](https://github.com/tsnlint/tsnlint/releases):
`code --install-extension tsnlint-1.2.3.vsix`.

It needs:

- **`@tsnlint/core`** in the package, or above it, with a `tsnlint.config.ts`. A file with no
  `tsnlint.config.ts` above it is judged by none, and nothing is started for it.
- **the TypeScript 7 extension** (`typescriptteam.native-preview`), running as the window's
  TypeScript. The rules read the program its server already holds, so there is no second one.

tsnlint runs in a process of its own (`tsnlint --lsp`), so a rule that throws or takes long holds up
no other extension. It is started again if it crashes, and moved to the new server when TypeScript
restarts. It runs the workspace's own code, so it stays off in a workspace you have not trusted.

**tsnlint: Restart tsnlint** starts it afresh: after updating `@tsnlint/core`, or after changing a
rule's own source, which a running tsnlint keeps as it first loaded it. The **tsnlint** output
channel says which tsnlint runs, and each file's findings and time.

Other extensions can ask for a file's findings with the command `tsnlint.findings`, given its path,
and its text where the editor may not have read it yet.
