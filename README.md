# tsnlint

Lint rules on TypeScript 7 with ESLint's semantics, run on TypeScript 7's own API rather than in
ESLint: a `tsnlint.config.ts` per folder naming rule sets, directives, bulk suppressions, a command
line, and the host an editor runs over its own TypeScript 7 server.

| Package                          |                                                                      |
| -------------------------------- | -------------------------------------------------------------------- |
| [`@tsnlint/core`](packages/core) | The runtime: the `tsnlint` command, its language server (`tsnlint --lsp`) and the API an editor host calls. |
| [`tsnlint`](packages/vscode) | The VS Code extension: runs a project's own tsnlint and shows its findings. Each [release](https://github.com/tsnlint/tsnlint/releases) of it (`vscode-v*`) has its `.vsix`. |

Rule sets are packages of their own and import nothing of tsnlint: they fit the shape it runs
(`packages/core/src/ruleSet.ts`).

## Development

A pnpm workspace, checked with turbo.

```sh
pnpm install
pnpm check     # every package's type check, lint, format check, tests and build (turbo.json)
```

Private packages hold the workspace's own tooling: `common-tsconfig` (the compiler options, and
the editor's TypeScript 7), `common-eslint-config` (the ESLint and Oxlint layers) and
`common-tsnlint` (the generic rules on TypeScript 7, which each `tsnlint.config.ts` names). tsnlint
lints itself with them, and with its own command.

### Dev container

Open the repository in VS Code and pick **Dev Containers: Reopen in Container**. The image is built
on your machine from `.devcontainer/` alone, with no login; the first build takes a few minutes. It
brings Node, pnpm, GitHub's CLI, Claude Code, and this repository's own tooling, built from source:

- **`.devcontainer/extensions/`**: VS Code extensions. `claude-link` shares the window's language
  servers with Claude Code, `tsgo-link` makes the editor's TypeScript 7 server available to the
  rules on TypeScript 7 (shown in the editor, judged by `@tsnlint/core`) and to ESLint,
  `claude-sessions` resumes sessions left open, and `late-start` starts extensions that VS Code gave
  up on while its window was hidden.
- **`.devcontainer/plugins/`**: Claude Code plugins. `dev-container` holds the extensions' MCP
  servers and the hooks; the `relay-claude-*` plugins report the editor's errors to Claude Code.

They are private packages of the workspace, so `pnpm run check` covers them and nothing publishes
them. Rebuild the container after changing one. Logins and caches are kept in Docker volumes named
after the folder.

## Releasing

Push conventional commits to `main`: CI releases each package with semantic-release, tagged by its
folder (`core-v1.2.3`), and publishes it with npm's trusted publishing. A machine needs access to
push to GitHub, and no npm login.

The VS Code extension (`packages/vscode`) is released the same way, to GitHub alone: its release
`vscode-v1.2.3` has the extension as `tsnlint-1.2.3.vsix`, at
`https://github.com/tsnlint/tsnlint/releases/download/vscode-v1.2.3/tsnlint-1.2.3.vsix`. Download it
by its tag: GitHub's "latest" release is whichever package was released last.
`pnpm --filter tsnlint run package` builds one of your own, `packages/vscode/tsnlint.vsix`.

A **new public package** needs one step by hand first, as npm lets a package trust CI only once it
exists. The dev container says so when it opens. A maintainer of the npm organization `tsnlint`,
with two-factor authentication on npm:

1. adds the package's folder to the `for pkg in` lists in `.github/workflows/ci.yml` and to the
   root's `release` script;
2. runs `pnpm run npm:setup`, which logs in to npm, publishes a placeholder and has the package
   trust `ci.yml`, asking before each;
3. releases from CI **within two days**: a trust setting not used by then expires. Then, or when npm
   says one exists already: `npm trust list <package>`, `npm trust revoke <package> --id <id>`, and
   run the setup again.

## Licence

MIT, see [LICENSE.md](LICENSE.md).
