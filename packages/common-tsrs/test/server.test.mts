// The workspace's one tsrs (src/server/server.mts), run on a project of its own: the real tsrs, an editor on
// it, and `tsc` and API sessions beside that editor.
import assert from "node:assert/strict"
import { execFileSync, spawn, type ChildProcess } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { after, test } from "node:test"
import { pathToFileURL } from "node:url"
import { changed, documents } from "../src/server/documents.mts"
import { framed, reader, type Message } from "../src/server/messages.mts"
import { executable, native } from "../src/install/find.mts"

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "shared-tsrs-")))
const HOME = path.join(ROOT, "node_modules/.typescript7")
const CONNECTOR = [path.join(import.meta.dirname, "../src/connect/tsc.mts"), HOME, native()]
process.env.TSRS_IDLE_MS = "1000"

fs.mkdirSync(HOME, { recursive: true })
fs.mkdirSync(path.join(ROOT, "src"))
fs.symlinkSync(executable(), path.join(HOME, "tsrs"))
const write = (name: string, text: string): void => {
  fs.writeFileSync(path.join(ROOT, name), text)
}
write(
  "tsconfig.json",
  '{"compilerOptions":{"strict":true,"outDir":"dist","rootDir":"src","module":"nodenext","target":"es2024","types":[]},"include":["src"]}',
)

const children = new Set<ChildProcess>()
after(() => {
  for (const child of children) child.kill()
  fs.rmSync(ROOT, { recursive: true, force: true })
})

/** The connector with `args`: its exit code and what it printed. */
const tsc = async (...args: ReadonlyArray<string>): Promise<readonly [number | null, string]> => {
  const child = spawn(process.execPath, [...CONNECTOR, ...args], { cwd: ROOT })
  const said: Array<string> = []
  child.stdout.on("data", (chunk: Buffer) => said.push(chunk.toString()))
  child.stderr.on("data", (chunk: Buffer) => said.push(chunk.toString()))
  return new Promise((resolve) => {
    child.once("close", (code) => {
      resolve([code, said.join("")])
    })
  })
}

/** The folder a process runs in. */
const folderOf = (pid: string): string | undefined => {
  try {
    if (process.platform === "linux") return fs.readlinkSync(`/proc/${pid}/cwd`)
    const told = execFileSync("lsof", ["-a", "-p", pid, "-d", "cwd", "-Fn"], { encoding: "utf8" })
    return /^n(?<folder>.*)$/mu.exec(told)?.groups?.folder
  } catch {
    return undefined
  }
}

/** The tsrs processes serving this test's project. */
const pids = (): ReadonlyArray<string> =>
  execFileSync("ps", ["-A", "-o", "pid=,args="], { encoding: "utf8" })
    .split("\n")
    .filter((line) => line.includes("tsrs --lsp"))
    .map((line) => line.trim().split(" ")[0] ?? "")
    .filter((pid) => folderOf(pid) === ROOT)

const servers = (): number => pids().length

/** A language client on the connector. */
const WINDOW = { workspace: { didChangeWatchedFiles: { dynamicRegistration: true } } }
const editor = async (processId = process.pid, capabilities: object = WINDOW) => {
  const child = spawn(process.execPath, [...CONNECTOR, "--lsp", "--stdio"], {
    stdio: ["pipe", "pipe", "inherit"],
  })
  children.add(child)
  const waiting = new Map<unknown, (message: Message) => void>()
  const registered: Array<object> = []
  let asked = 0
  child.stdout.on(
    "data",
    reader((message) => {
      if (message.method === undefined) waiting.get(message.id)?.(message)
      else if (message.id !== undefined) {
        const { registrations = [] } = message.params as { registrations?: ReadonlyArray<object> }
        registered.push(...registrations)
        child.stdin.write(framed({ id: message.id, result: null }))
      }
    }),
  )
  const ask = async (method: string, params: unknown): Promise<Message> =>
    new Promise((resolve) => {
      asked += 1
      waiting.set(asked, resolve)
      child.stdin.write(framed({ id: asked, method, params }))
    })
  const tell = (method: string, params: unknown): void => {
    child.stdin.write(framed({ method, params }))
  }
  await ask("initialize", {
    processId,
    rootUri: pathToFileURL(ROOT).href,
    capabilities,
  })
  tell("initialized", {})
  const codes = async (uri: string): Promise<ReadonlyArray<number>> => {
    const { result } = await ask("textDocument/diagnostic", { textDocument: { uri } })
    return (result as { items: ReadonlyArray<{ code: number }> }).items.map(({ code }) => code)
  }
  return {
    tell,
    codes,
    registered,
    close: async (): Promise<void> => {
      children.delete(child)
      await new Promise((resolve) => {
        child.once("close", resolve)
        child.stdin.end()
      })
    },
  }
}

const A = pathToFileURL(path.join(ROOT, "src/a.ts")).href
const opened = (text: string) => ({
  textDocument: { uri: A, languageId: "typescript", version: 1, text },
})

test("commands at once share one tsrs, find what is wrong and read each file as it is now", async () => {
  write("src/a.ts", "export const a: number = 1\n")
  const together = await Promise.all([tsc("-b"), tsc("-p", "."), tsc("-b", "--force")])
  assert.deepEqual(together, [
    [0, ""],
    [0, ""],
    [0, ""],
  ])
  assert.equal(servers(), 1)
  assert.ok(fs.existsSync(path.join(ROOT, "dist/a.js")))
  write("src/b.ts", "export const b: number = 'x'\n")
  const found = "src/b.ts(1,14): error TS2322: Type 'string' is not assignable to type 'number'.\n"
  assert.deepEqual(await tsc("-p", "."), [2, found])
  assert.deepEqual(await tsc("-b"), [2, found])
  assert.deepEqual(await tsc("-p", ".", "--noCheck"), [0, ""])
  fs.rmSync(path.join(ROOT, "src/b.ts"))
  assert.deepEqual(await tsc("-p", "."), [0, ""])
})

test("a flag it does not take is refused by name", async () => {
  const [code, said] = await tsc("--watch")
  assert.equal(code, 1)
  assert.match(said, /^tsc --watch: not taken/u)
})

test("editors and commands share one tsrs, a command reading the disk beside an unsaved file", async () => {
  const first = await editor()
  first.tell("textDocument/didOpen", opened("export const a: number = 'unsaved'\n"))
  assert.deepEqual(await first.codes(A), [2322])
  const [again, [code]] = await Promise.all([editor(), tsc("-p", ".")])
  assert.equal(code, 0)
  assert.equal(servers(), 1)
  write("src/b.ts", "export const b: number = 'x'\n")
  assert.equal((await tsc("-p", "."))[0], 2)
  fs.rmSync(path.join(ROOT, "src/b.ts"))

  again.tell("textDocument/didOpen", opened("export const a: number = 1\n"))
  assert.deepEqual(await again.codes(A), [])
  await again.close()
  first.tell("textDocument/didChange", {
    textDocument: { uri: A, version: 2 },
    contentChanges: [{ text: "export const a: number = 'again'\n" }],
  })
  assert.deepEqual(await first.codes(A), [2322])
  await first.close()
})

test("a client joined to another's tsrs keeps it when the other's process ends", async () => {
  const other = spawn("sleep", ["60"], { stdio: "ignore" })
  children.add(other)
  const first = await editor(other.pid)
  const second = await editor()
  other.kill()
  await first.close()
  // * tsrs looks for the process it was given every few seconds.
  await new Promise((later) => setTimeout(later, 12_000))
  second.tell("textDocument/didOpen", opened("export const a: number = 'x'\n"))
  const answered = await Promise.race([
    second.codes(A),
    new Promise((later) => setTimeout(later, 3000, "no answer")),
  ])
  assert.deepEqual(answered, [2322])
  await second.close()
})

test("a client that connects as the shared process ends as idle is served by the next", async () => {
  write("src/a.ts", "export const a: number = 1\n")
  assert.deepEqual(await tsc("-p", "."), [0, ""])
  const shared = execFileSync("ps", ["-o", "ppid=", "-p", pids()[0] ?? ""], { encoding: "utf8" })
  // * Held still past its idle time, as on a busy machine: it wakes to end, the client waiting.
  process.kill(Number(shared), "SIGSTOP")
  await new Promise((later) => setTimeout(later, 1500))
  const waiting = [tsc("-p", "."), tsc("-p", "."), tsc("-p", ".")]
  await new Promise((later) => setTimeout(later, 1000))
  process.kill(Number(shared), "SIGCONT")
  assert.deepEqual(await Promise.all(waiting), [
    [0, ""],
    [0, ""],
    [0, ""],
  ])
})

const B = pathToFileURL(path.join(ROOT, "src/b.ts")).href
const USES_A = 'import { a } from "./a.js"\nexport const b: number = a\n'
const openB = {
  textDocument: { uri: B, languageId: "typescript", version: 1, text: USES_A },
}

test("a window joins the tsrs that runs, and is told what changed with none there", async () => {
  write("src/a.ts", "export const a: number = 1\n")
  write("src/b.ts", USES_A)
  assert.deepEqual(await tsc("-p", "."), [0, ""])
  const running = pids()
  assert.equal(running.length, 1)

  const first = await editor()
  assert.deepEqual(pids(), running)
  first.tell("textDocument/didOpen", openB)
  assert.deepEqual(await first.codes(B), [])
  await first.close()

  write("src/a.ts", "export const a: string = 'x'\n")
  const second = await editor()
  second.tell("textDocument/didOpen", openB)
  assert.deepEqual(await second.codes(B), [2322])
  assert.ok(second.registered.length > 0, "it is asked to report the files that change")
  await second.close()

  fs.rmSync(path.join(ROOT, "src/a.ts"))
  const third = await editor()
  third.tell("textDocument/didOpen", openB)
  assert.deepEqual(await third.codes(B), [2307])
  await third.close()
  assert.deepEqual(pids(), running)
})

test("a client that watches no files is told of them all the same", async () => {
  write("src/a.ts", "export const a: number = 1\n")
  const claude = await editor(process.pid, {})
  claude.tell("textDocument/didOpen", openB)
  assert.deepEqual(await claude.codes(B), [])
  write("src/a.ts", "export const a: string = 'x'\n")
  await new Promise((later) => setTimeout(later, 2100))
  assert.deepEqual(await claude.codes(B), [2322])
  await claude.close()
  fs.rmSync(path.join(ROOT, "src/b.ts"))
})

test("a window unlike the last, or packages installed since, start another tsrs", async () => {
  const [before] = pids()
  const updated = await editor(process.pid, { ...WINDOW, textDocument: {} })
  const [after] = pids()
  assert.notEqual(after, before)
  assert.equal(servers(), 1)
  await updated.close()
  write("node_modules/.modules.yaml", "")
  assert.equal((await tsc("-p", "."))[0], 0)
  assert.notEqual(pids()[0], after)
  assert.equal(servers(), 1)
})

test("it is gone once nothing has used it", async () => {
  const until = Date.now() + 15_000
  while (servers() > 0 && Date.now() < until) await new Promise((later) => setTimeout(later, 100))
  assert.equal(servers(), 0)
})

test("a change is made in the text as its range counts", () => {
  const at = (line: number, character: number) => ({ line, character })
  assert.equal(
    changed("a\r\nbc\nd", [{ range: { start: at(1, 1), end: at(2, 0) }, text: "X" }]),
    "a\r\nbXd",
  )
  assert.equal(changed("ab", [{ range: { start: at(0, 9), end: at(9, 0) }, text: "c" }]), "abc")
  assert.equal(changed("ab", [{ text: "whole" }]), "whole")
})

test("a file two clients hold is opened once and closed with the last", () => {
  const told: Array<string> = []
  const open = documents((method) => told.push(method))
  const [one, two] = [{}, {}]
  const close = { textDocument: { uri: A } }
  open.heard(one, "textDocument/didOpen", opened("1"))
  open.heard(two, "textDocument/didOpen", opened("2"))
  open.heard(one, "textDocument/didClose", close)
  assert.deepEqual(told, ["textDocument/didOpen", "textDocument/didChange"])
  open.left(two)
  assert.equal(told.at(-1), "textDocument/didClose")
  assert.equal(open.heard(one, "textDocument/didSave", close), false)
})
