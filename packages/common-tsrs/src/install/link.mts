#!/usr/bin/env node
// Writes the workspace's TypeScript 7 into its node_modules/.typescript7. The root's postinstall runs
// it (`link-typescript7`), so an upgrade of @effect/tsgo reaches all of it at once:
//
// - `tsrs`, a link to tsrs itself, which server/server.mts runs.
// - `tsc`, connect/tsc.mts, which connects to the one running tsrs and starts no compiler of its own.
//   VS Code's TypeScript extension, Claude Code's relay and tsnlint start it by this path; every
//   other `tsc` and TypeScript 7's API through lib/tsc, which stands in for the compiler of
//   TypeScript 7's package (the overrides in pnpm-workspace.yaml), so that one is never installed.
//
// Oxlint finds the `tsrs` package by itself, for its type-aware rules; it runs a process of its own,
// as tsrs lints in no process that serves others.
import fs from "node:fs"
import path from "node:path"
import { executable, native } from "./find.mts"

const home = path.join(process.cwd(), "node_modules", ".typescript7")
const connector = path.join(
  import.meta.dirname,
  `../connect/tsc${path.extname(import.meta.filename)}`,
)
const command = Object.freeze(["node", connector, home, native()])

fs.mkdirSync(home, { recursive: true })
const tsrs = path.join(home, "tsrs")
fs.rmSync(tsrs, { force: true })
fs.symlinkSync(executable(), tsrs)
fs.writeFileSync(
  path.join(home, "tsc"),
  [
    "#!/bin/sh",
    "# Written by link-typescript7 (the root's postinstall): connects to the",
    "# workspace's one tsrs.",
    `exec ${command.map((part) => JSON.stringify(part)).join(" ")} "$@"`,
    "",
  ].join("\n"),
  { mode: 0o755 },
)
