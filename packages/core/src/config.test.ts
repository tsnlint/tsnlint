// A tsnlint.config.ts importing a workspace package by name, which resolves to its sources only
// under an export condition the workspace's root package.json names (`tsnlint.conditions`): the
// config loads with it, as the host loads every config; without it, the import fails.
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { after, test } from "node:test"
import { configFolderOf, ruleSetsOf } from "./config.ts"

/** The test's workspace, outside node_modules, where Node strips no TypeScript. */
const WORKSPACE = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "tsnlint-conditions-"))

/** `text` written to `file` in the workspace, its folders made. */
const write = (file: string, text: string): void => {
  fs.mkdirSync(path.dirname(path.join(WORKSPACE, file)), { recursive: true })
  fs.writeFileSync(path.join(WORKSPACE, file), text)
}

after(() => {
  fs.rmSync(WORKSPACE, { recursive: true, force: true })
})

test("a config's imports resolve under the conditions the workspace names", async () => {
  write("pnpm-workspace.yaml", "packages:\n  - packages/*\n")
  write(
    "package.json",
    JSON.stringify({ name: "workspace", private: true, tsnlint: { conditions: ["demo-source"] } }),
  )
  // A rule set package whose sources are reached under the condition alone: its build is missing.
  write(
    "packages/rules/package.json",
    JSON.stringify({
      name: "demo-rules",
      type: "module",
      exports: { ".": { "demo-source": "./source.js", default: "./built.js" } },
    }),
  )
  write(
    "packages/rules/source.js",
    'export const rules = { name: "demo", analysis: async () => ({ findingsIn: async () => [], findings: async () => [] }) }\n',
  )
  write("packages/app/package.json", JSON.stringify({ name: "app", type: "module" }))
  write(
    "packages/app/tsnlint.config.ts",
    'import { rules } from "demo-rules"\n\nexport default [rules]\n',
  )
  fs.mkdirSync(path.join(WORKSPACE, "packages/app/node_modules"))
  fs.symlinkSync("../../rules", path.join(WORKSPACE, "packages/app/node_modules/demo-rules"))

  const app = path.join(WORKSPACE, "packages/app")
  assert.equal(configFolderOf(path.join(app, "src/index.ts")), app)
  const sets = await ruleSetsOf(app)
  assert.deepEqual(
    sets.map((set) => set.name),
    ["demo"],
  )
})
