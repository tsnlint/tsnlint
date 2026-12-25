# tsnlint

Lint rules on TypeScript 7 with ESLint's semantics, run on TypeScript 7's own API rather than in
ESLint: a `tsnlint.config.ts` per folder naming rule sets, directives, bulk suppressions, a command
line, and the host an editor runs over its own TypeScript 7 server.

| Package                          |                                                                      |
| -------------------------------- | -------------------------------------------------------------------- |
| [`@tsnlint/core`](packages/core) | The runtime: the `tsnlint` command and the API an editor host calls. |

Rule sets are packages of their own and import nothing of tsnlint: they fit the shape it runs
(`packages/core/src/ruleSet.ts`).

## Development

A pnpm workspace (`pnpm@11`, Node 24.22 or later).

```sh
pnpm install
pnpm check     # the format check, then every package's type check, lint, tests and build
```

Packages type-check and build with TypeScript 7 (`@typescript/native`); ESLint's typescript-eslint
reads TypeScript 6, at the root.

The dev container (`.devcontainer/`) is the shared one from
[donverduyn/devcontainer](https://github.com/donverduyn/devcontainer); the repository needs none of
it to build.

## Releasing

Push conventional commits to `main`: CI releases each package with semantic-release, tagged by its
folder (`core-v1.2.3`), and publishes it with npm's trusted publishing, so no npm token is stored.

A new package needs one step by hand first, as npm lets a package trust CI only once it exists: a
maintainer of the npm organization `tsnlint` publishes a placeholder of it, then has it trust this
repository's `.github/workflows/ci.yml` (`npm trust`), and adds its folder to the workflow's
`for pkg in` lists. A trust setting not used within two days expires.

## Licence

MIT, see [LICENSE.md](LICENSE.md).
