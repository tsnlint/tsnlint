# @tsnlint/common-tsrs

Makes a whole workspace run on one TypeScript 7 process: `tsc`, VS Code, ESLint, tsnlint,
react-runtime-lint and Claude Code all connect to it instead of each starting a compiler. That process
is [tsrs](https://github.com/oxc-project/tsrs), the Rust port, in Effect's build. The compiler is a
dependency; this package is only what connects everything to it.

## How it works, folder by folder

```text
1 install/   on pnpm install, writes our `tsc` where tools look for TypeScript 7

2 connect/   what runs when a tool starts that `tsc`  ─┐
             (VS Code, Claude Code, tsnlint, a build)  ├─ socket ─ 3 server/ ─ one tsrs
4 eslint/    ESLint's way in, through connect/        ─┘
```

| Folder         | Its job                                   | Files                                                                                                                                                                                                                                                                                                |
| -------------- | ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/install/` | Writes the workspace's `tsc`              | `link.mts` (the command `link-typescript7`), `find.mts` (where Effect's tsrs and TypeScript 7's package are)                                                                                                                                                                                         |
| `lib/tsc`      | Stands in for TypeScript 7's own compiler | Starts the `tsc` above                                                                                                                                                                                                                                                                               |
| `src/connect/` | Takes a tool to the server                | `tsc.mts` (the program tools start), `compile.mts` (`tsc -b`, `tsc -p`), `reach.mts` (reaches the server, starting it)                                                                                                                                                                               |
| `src/server/`  | Keeps the one tsrs and shares it          | `server.mts` (the process; gone a minute after its last use), `instance.mts` (tsrs and who is on it), `documents.mts` (files open in editors), `files.mts` (changes on disk no window saw), `profile.mts` (what a window can do), `messages.mts` (the protocol), `lock.mts` (one server a workspace) |
| `src/eslint/`  | Lets ESLint's rules wait for types        | `transport.mts`, `worker.mts`                                                                                                                                                                                                                                                                        |

`src/workspace.mts` says where a workspace's own files and socket are; `src/index.mts` is the entry.

## One entry

- **Imports** come from `@tsnlint/common-tsrs` alone: `apiOptions` (ESLint's session) and `programs` (where
  the programs are).
- **What can only start a program** starts `node_modules/.typescript7/tsc` alone. `tsc` and TypeScript's
  API reach it through `lib/tsc`: the overrides below put this package in the place of TypeScript 7's
  platform packages, so its own compiler is never installed and nothing can put it back.

What an install writes, in the workspace's `node_modules/.typescript7`: `tsc` (the connector), `tsrs`
(a link to it), and as it runs `window.json` and `tsrs.log`.

Outside this package: Oxlint, which finds the `tsrs` package of npm by itself and runs a process of its own.

## How it is set up

The root lists this package and `tsrs` (Oxlint's), and runs its `link-typescript7` in the `postinstall`. The
version of tsrs is this package's `@effect/tsgo`. Do not
run `effect-tsgo patch --typescript`: it looks for TypeScript 7 in Go, which is not there.

`pnpm-workspace.yaml` overrides TypeScript 7's platform packages:

```yaml
overrides:
  "@typescript/typescript-linux-arm64": workspace:@tsnlint/common-tsrs@*
  "@typescript/typescript-linux-x64": workspace:@tsnlint/common-tsrs@*
  "@typescript/typescript-darwin-arm64": workspace:@tsnlint/common-tsrs@*
  "@typescript/typescript-darwin-x64": workspace:@tsnlint/common-tsrs@*
```

`tsc` takes `-b [PROJECT...] [--force]`, `-p PROJECT [--noCheck]` and `--version`, and refuses the rest.
