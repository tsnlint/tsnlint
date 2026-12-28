// The example rule set (rules.ts) run through tsnlint, as a package of anyone's runs one: a
// tsnlint.config.ts naming it, loaded by the host (ruleSetsOf), judged over a session of
// TypeScript 7's API (judging) and by the command line. The fixture is a package inside this one,
// so the workspace's export conditions (the root package.json's `tsnlint.conditions`) let its
// config load @tsnlint/config from its sources, as every config of the workspace does.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"
import { after, before, test } from "node:test"
import { API } from "@typescript/native/async"
// eslint-disable-next-line no-restricted-imports -- the example sits beside src/, unpublished, and the package has no `#/` alias to reach src/ by
import { judging, ruleSetsOf, trees } from "../src/index.ts"

/** The package's folder. */
const PACKAGE = path.resolve(import.meta.dirname, "..")

/** The fixture: a package whose tsnlint.config.ts names the example rule set. */
const FIXTURE = path.join(PACKAGE, `.example-test-${String(process.pid)}`)

/** The file judged, each `await` on a line of its own. */
const AWAITS = [
  "export const run = async (",
  "  load: () => Promise<number>,",
  "  value: number,",
  "  maybe: Promise<number> | number,",
  "  anything: unknown,",
  "): Promise<number> => {",
  "  await load()",
  "  await value",
  "  await maybe",
  "  await anything",
  "  // tsnlint-disable-next-line example/await-thenable -- a directive applies to it as to any rule",
  "  await 1",
  "  return 0",
  "}",
  "",
].join("\n")

before(() => {
  const files: Readonly<Record<string, string>> = {
    "package.json": JSON.stringify({ name: "example-fixture", private: true, type: "module" }),
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, noEmit: true, target: "ES2023", module: "ESNext" },
      include: ["src"],
    }),
    "tsnlint.config.ts": [
      `import { example } from ${JSON.stringify(path.join(import.meta.dirname, "rules.ts"))}`,
      "export default [example(import.meta.dirname)]",
      "",
    ].join("\n"),
    "src/awaits.ts": AWAITS,
  }
  Object.entries(files).forEach(([name, text]) => {
    fs.mkdirSync(path.dirname(path.join(FIXTURE, name)), { recursive: true })
    fs.writeFileSync(path.join(FIXTURE, name), text)
  })
})

after(() => {
  fs.rmSync(FIXTURE, { recursive: true, force: true })
})

test("the host loads the example from a tsnlint.config.ts and names its findings in full", async () => {
  const sets = await ruleSetsOf(FIXTURE)
  assert.deepEqual(
    sets.map((one) => one.name),
    ["example"],
  )
  await using api = new API({ cwd: FIXTURE })
  const tsconfig = path.join(FIXTURE, "tsconfig.json")
  const snapshot = await api.createSnapshot({ openProjects: [tsconfig], ensurePrograms: true })
  const project = snapshot.getConfiguredProject(tsconfig)
  assert.ok(project !== undefined, `${tsconfig} was not opened`)
  const judged = await judging(project, sets, { cwd: FIXTURE, trees: trees(), info: false })
  const found = await judged.findings((fileName) => fileName.startsWith(`${FIXTURE}/src/`))
  // `await value` alone: a promise, a union and unknown are left alone, `await 1` silenced.
  assert.deepEqual(
    found.map((one) => [one.rule, one.start.line]),
    [["example/await-thenable", 7]],
  )
})

test("the command line judges by it: exit code 1, its finding printed as ESLint prints", () => {
  const run = spawnSync(process.execPath, [path.join(PACKAGE, "bin/tsnlint.js")], {
    cwd: FIXTURE,
    encoding: "utf8",
    timeout: 120_000,
  })
  assert.equal(run.status, 1, run.stderr)
  assert.match(run.stdout, /8:3\s+error\s+Unexpected `await` of a value that is not a promise\./u)
  assert.match(run.stdout, /example\/await-thenable/u)
})
