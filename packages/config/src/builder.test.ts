// The builder on TypeScript 7: a rule set built of the test's own rules judges a small project,
// written into a temporary folder, over a session of TypeScript 7's API (the one
// @typescript/native bundles): each rule its own files, information only when asked, the host's
// trees reused and a file no rule judges never read.
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { after, test } from "node:test"
import type { SourceFile } from "@typescript/native/ast"
import { API, type Project } from "@typescript/native/async"
import { MutableHashMap, MutableRef } from "effect"
import {
  findingAt,
  ruleSet,
  TYPESCRIPT,
  type Rule,
  type RuleFinding,
  type RuleSetOptions,
  type Trees,
} from "./index.ts"

/** The tests' temporary folder, removed when they end. */
const FOLDER = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "tsnlint-config-"))
after(() => {
  fs.rmSync(FOLDER, { recursive: true, force: true })
})

/** The project's files (path -> text): TypeScript, JavaScript and a test. */
const FILES = Object.freeze({
  "src/a.ts": "export const a = 1\n",
  "src/b.js": "export const b = 2\n",
  "src/a.test.ts": "export const t = 3\n",
  "src/other.ts": "export const o = 4\n",
})

/** A project of FILES with a tsconfig.json, opened in a session of its own. */
const opened = async () => {
  const root = fs.mkdtempSync(path.join(FOLDER, "project-"))
  Object.entries({
    "tsconfig.json": JSON.stringify({
      compilerOptions: { strict: true, allowJs: true, noEmit: true },
      include: ["src"],
    }),
    ...FILES,
  }).forEach(([name, text]) => {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true })
    fs.writeFileSync(path.join(root, name), text)
  })
  const api = new API({ cwd: root })
  after(async () => {
    await api.close()
  })
  const tsconfig = path.join(root, "tsconfig.json")
  const snapshot = await api.createSnapshot({ openProjects: [tsconfig], ensurePrograms: true })
  const project = snapshot.getConfiguredProject(tsconfig)
  assert.ok(project !== undefined, `${tsconfig} was not opened`)
  return { root, project }
}

/** A rule reporting each file's first statement as `name`. */
const first =
  (name: string) =>
  (file: SourceFile): ReadonlyArray<RuleFinding> => {
    const [statement] = file.statements
    return statement === undefined ? [] : [findingAt(file, statement, name, `${name} judged it`)]
  }

/** Strings in order. */
const byText = (a: string, b: string): number => a.localeCompare(b)

/** `found` as `<file from root>: <rule>` lines, sorted. */
const lines = (root: string, found: ReadonlyArray<RuleFinding>): ReadonlyArray<string> =>
  found.map((one) => `${path.relative(root, one.fileName)}: ${one.rule}`).toSorted(byText)

/** The options the command line judges with: no information, trees of its own. */
const options = (root: string, trees: Trees = MutableHashMap.empty()): RuleSetOptions => ({
  cwd: root,
  trees,
  info: false,
})

test("each rule judges its own files: SOURCES unset, its `files` less its `ignores`", async () => {
  const { root, project } = await opened()
  const rules: ReadonlyArray<Rule> = [
    { judge: () => first("every") },
    {
      files: TYPESCRIPT,
      ignores: ["**/*.test.ts", "src/other.ts"],
      judge: () => first("typed"),
    },
  ]
  const analysis = await ruleSet({ name: "test", root, rules }).analysis(project, options(root))
  const found = await analysis.findings((fileName) => fileName.startsWith(root))
  assert.deepEqual(lines(root, found), [
    "src/a.test.ts: every",
    "src/a.ts: every",
    "src/a.ts: typed",
    "src/b.js: every",
    "src/other.ts: every",
  ])
  // One file, as the editor asks, alike.
  assert.deepEqual(lines(root, await analysis.findingsIn(path.join(root, "src/other.ts"))), [
    "src/other.ts: every",
  ])
  // A finding spans its node, from its first token.
  const [one] = await analysis.findingsIn(path.join(root, "src/b.js"))
  assert.deepEqual(
    [one?.start, one?.end],
    [
      { line: 0, character: 0 },
      { line: 0, character: 18 },
    ],
  )
})

test("the globs are matched from the root, not the host's folder", async () => {
  const { root, project } = await opened()
  const set = ruleSet({
    name: "test",
    root: path.join(root, "src"),
    rules: [{ files: ["a.ts"], judge: () => first("rooted") }],
  })
  const analysis = await set.analysis(project, options(root))
  const found = await analysis.findings(() => true)
  assert.deepEqual(lines(root, found), ["src/a.ts: rooted"])
})

test("an information rule judges only when the host asks for information, as information", async () => {
  const { root, project } = await opened()
  const set = ruleSet({
    name: "test",
    root,
    rules: [
      { files: ["src/a.ts"], judge: () => first("error") },
      { files: ["src/a.ts"], information: true, judge: () => first("info") },
    ],
  })
  const fileName = path.join(root, "src/a.ts")
  /** The rule and severity of each finding in the file, judged with `info`. */
  const judged = async (info: boolean) => {
    const analysis = await set.analysis(project, { ...options(root), info })
    const found = await analysis.findingsIn(fileName)
    return found.map((one) => [one.rule, one.severity])
  }
  assert.deepEqual(await judged(false), [["error", undefined]])
  assert.deepEqual(await judged(true), [
    ["error", undefined],
    ["info", "information"],
  ])
})

test("a judge is made once a snapshot, from the project and the options", async () => {
  const { root, project } = await opened()
  const made = MutableRef.make<ReadonlyArray<Project>>([])
  const set = ruleSet({
    name: "test",
    root,
    rules: [
      {
        judge: (given, { cwd }) => {
          MutableRef.update(made, (before) => [...before, given])
          assert.equal(cwd, root)
          return first("made")
        },
      },
    ],
  })
  const analysis = await set.analysis(project, options(root))
  await analysis.findings(() => true)
  await analysis.findingsIn(path.join(root, "src/a.ts"))
  assert.deepEqual(MutableRef.get(made), [project])
})

test("the host's trees are reused and kept; a file no rule judges is never read", async () => {
  const { root, project } = await opened()
  const trees: Trees = MutableHashMap.empty()
  const held = path.join(root, "src/a.ts")
  const heldTree = await project.program.getSourceFile(held)
  assert.ok(heldTree !== undefined)
  MutableHashMap.set(trees, held, heldTree)
  const seen = MutableRef.make<ReadonlyArray<SourceFile>>([])
  /** A judge noting each file it is asked for. */
  const noting = (file: SourceFile): ReadonlyArray<RuleFinding> => {
    MutableRef.update(seen, (before) => [...before, file])
    return []
  }
  const set = ruleSet({
    name: "test",
    root,
    rules: [
      {
        files: ["src/a.ts", "src/b.js"],
        judge: () => noting,
      },
    ],
  })
  const analysis = await set.analysis(project, options(root, trees))
  await analysis.findings(() => true)
  assert.ok(MutableRef.get(seen).includes(heldTree), "the tree the host held is the one judged")
  assert.deepEqual([...MutableHashMap.keys(trees)].toSorted(byText), [
    held,
    path.join(root, "src/b.js"),
  ])
})
