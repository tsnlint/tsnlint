// The workspace's one tsrs (src/server/server.mts), run on a project of its own: the real tsrs, an editor on
// it, and `tsc` and API sessions beside that editor.
import assert from "node:assert/strict"
import { execFileSync, spawn, type ChildProcess } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { after, test } from "node:test"
import { setTimeout as sleep } from "node:timers/promises"
import { pathToFileURL } from "node:url"
import * as MutableRef from "effect/MutableRef"
import { executable, native } from "#/install/find"
import { changed, documents } from "#/server/documents"
import { framed, reader, type Message } from "#/server/messages"
import { field, withEntry } from "#/values"

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "shared-tsrs-")))
const HOME = path.join(ROOT, "node_modules/.typescript7")
const CONNECTOR = Object.freeze([
  path.join(import.meta.dirname, "../src/connect/tsc.mts"),
  HOME,
  native(),
])
process.env.TSRS_IDLE_MS = "1000"

/** How long a process of the test may run: a hung one fails it rather than holding it. */
const PROCESS_MS = 120_000

/** How long `ps` and `lsof` may take. */
const LIST_MS = 10_000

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

/** The processes the test started and has not yet seen end. */
const running = (): {
  readonly add: (child: ChildProcess) => void
  readonly remove: (child: ChildProcess) => void
  readonly all: () => ReadonlySet<ChildProcess>
} => {
  const children = MutableRef.make<ReadonlySet<ChildProcess>>(new Set())
  return {
    add: (child) => {
      MutableRef.set(children, new Set([...MutableRef.get(children), child]))
    },
    remove: (child) => {
      MutableRef.set(
        children,
        new Set([...MutableRef.get(children)].filter((one) => one !== child)),
      )
    },
    all: () => MutableRef.get(children),
  }
}
const children = running()
after(() => {
  children.all().forEach((child) => {
    child.kill()
  })
  fs.rmSync(ROOT, { recursive: true, force: true })
})

/** The connector with `args`: its exit code and what it printed. */
const tsc = async (...args: ReadonlyArray<string>): Promise<readonly [number | null, string]> => {
  const child = spawn(process.execPath, [...CONNECTOR, ...args], {
    cwd: ROOT,
    timeout: PROCESS_MS,
  })
  const said = MutableRef.make("")
  const heard = (chunk: Buffer): void => {
    MutableRef.set(said, MutableRef.get(said) + chunk.toString())
  }
  child.stdout.on("data", heard)
  child.stderr.on("data", heard)
  return new Promise((resolve) => {
    child.once("close", (code) => {
      resolve([code, MutableRef.get(said)])
    })
  })
}

/** The folder a process runs in. */
const folderOf = (pid: string): string | undefined => {
  try {
    if (process.platform === "linux") return fs.readlinkSync(`/proc/${pid}/cwd`)
    const told = execFileSync("lsof", ["-a", "-p", pid, "-d", "cwd", "-Fn"], {
      encoding: "utf8",
      timeout: LIST_MS,
    })
    return /^n(?<folder>.*)$/mu.exec(told)?.groups?.folder
  } catch {
    return undefined
  }
}

/** The tsrs processes serving this test's project. */
const pids = (): ReadonlyArray<string> =>
  execFileSync("ps", ["-A", "-o", "pid=,args="], { encoding: "utf8", timeout: LIST_MS })
    .split("\n")
    .filter((line) => line.includes("tsrs --lsp"))
    .map((line) => line.trim().split(" ", 1)[0] ?? "")
    .filter((pid) => folderOf(pid) === ROOT)

const servers = (): number => pids().length

/** The diagnostics' codes in a `textDocument/diagnostic` answer's result. */
const codesIn = (result: unknown): ReadonlyArray<number> => {
  const items = field(result, "items")
  return Array.isArray(items)
    ? items
        .map((item: unknown) => field(item, "code"))
        .filter((code): code is number => typeof code === "number")
    : []
}

/** A language client on the connector. */
const WINDOW = Object.freeze({
  workspace: Object.freeze({ didChangeWatchedFiles: Object.freeze({ dynamicRegistration: true }) }),
})
const editor = async (
  processId = process.pid,
  capabilities: object = WINDOW,
): Promise<{
  readonly tell: (method: string, params: unknown) => void
  readonly codes: (uri: string) => Promise<ReadonlyArray<number>>
  readonly registered: () => ReadonlyArray<unknown>
  readonly close: () => Promise<void>
}> => {
  const child = spawn(process.execPath, [...CONNECTOR, "--lsp", "--stdio"], {
    stdio: ["pipe", "pipe", "inherit"],
    timeout: PROCESS_MS,
  })
  children.add(child)
  const waiting = MutableRef.make<ReadonlyMap<unknown, (message: Message) => void>>(new Map())
  const registered = MutableRef.make<ReadonlyArray<unknown>>([])
  const asked = MutableRef.make(0)
  child.stdout.on(
    "data",
    reader((message) => {
      if (message.method === undefined) MutableRef.get(waiting).get(message.id)?.(message)
      else if (message.id !== undefined) {
        const registrations = field(message.params, "registrations")
        if (Array.isArray(registrations)) {
          const told: ReadonlyArray<unknown> = registrations
          MutableRef.set(registered, [...MutableRef.get(registered), ...told])
        }
        child.stdin.write(framed({ id: message.id, result: null }))
      }
    }),
  )
  const ask = async (method: string, params: unknown): Promise<Message> =>
    new Promise((resolve) => {
      const id = MutableRef.get(asked) + 1
      MutableRef.set(asked, id)
      MutableRef.set(waiting, withEntry(MutableRef.get(waiting), id, resolve))
      child.stdin.write(framed({ id, method, params }))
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
  return {
    tell,
    codes: async (uri) => {
      const { result } = await ask("textDocument/diagnostic", { textDocument: { uri } })
      return codesIn(result)
    },
    registered: () => MutableRef.get(registered),
    close: async () => {
      children.remove(child)
      const closed = new Promise((resolve) => {
        child.once("close", resolve)
      })
      child.stdin.end()
      await closed
    },
  }
}

const A = pathToFileURL(path.join(ROOT, "src/a.ts")).href
const opened = (text: string): object => ({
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
  const [failed] = await tsc("-p", ".")
  assert.equal(failed, 2)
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
  const other = spawn("sleep", ["60"], { stdio: "ignore", timeout: PROCESS_MS })
  children.add(other)
  const first = await editor(other.pid)
  const second = await editor()
  other.kill()
  await first.close()
  // * tsrs ends within 2.8-3.9 s of the process it was given ending (tsrs 7.1.0, measured over 8
  // * runs), so 6 s is past the check that would end a tsrs given the other process.
  await sleep(6000)
  second.tell("textDocument/didOpen", opened("export const a: number = 'x'\n"))
  const answered = await Promise.race([second.codes(A), sleep(3000, "no answer")])
  assert.deepEqual(answered, [2322])
  await second.close()
})

test("a client that connects as the shared process ends as idle is served by the next", async () => {
  write("src/a.ts", "export const a: number = 1\n")
  assert.deepEqual(await tsc("-p", "."), [0, ""])
  const shared = execFileSync("ps", ["-o", "ppid=", "-p", pids()[0] ?? ""], {
    encoding: "utf8",
    timeout: LIST_MS,
  })
  // * Held still past its idle time, as on a busy machine: it wakes to end, the client waiting.
  process.kill(Number(shared), "SIGSTOP")
  await sleep(1500)
  const waiting = [tsc("-p", "."), tsc("-p", "."), tsc("-p", ".")]
  await sleep(1000)
  process.kill(Number(shared), "SIGCONT")
  assert.deepEqual(await Promise.all(waiting), [
    [0, ""],
    [0, ""],
    [0, ""],
  ])
})

const B = pathToFileURL(path.join(ROOT, "src/b.ts")).href
const USES_A = 'import { a } from "./a.js"\nexport const b: number = a\n'
const openB = Object.freeze({
  textDocument: Object.freeze({ uri: B, languageId: "typescript", version: 1, text: USES_A }),
})

test("a window joins the tsrs that runs, and is told what changed with none there", async () => {
  write("src/a.ts", "export const a: number = 1\n")
  write("src/b.ts", USES_A)
  assert.deepEqual(await tsc("-p", "."), [0, ""])
  const serving = pids()
  assert.equal(serving.length, 1)

  const first = await editor()
  assert.deepEqual(pids(), serving)
  first.tell("textDocument/didOpen", openB)
  assert.deepEqual(await first.codes(B), [])
  await first.close()

  write("src/a.ts", "export const a: string = 'x'\n")
  const second = await editor()
  second.tell("textDocument/didOpen", openB)
  assert.deepEqual(await second.codes(B), [2322])
  assert.ok(second.registered().length > 0, "it is asked to report the files that change")
  await second.close()

  fs.rmSync(path.join(ROOT, "src/a.ts"))
  const third = await editor()
  third.tell("textDocument/didOpen", openB)
  assert.deepEqual(await third.codes(B), [2307])
  await third.close()
  assert.deepEqual(pids(), serving)
})

test("a client that watches no files is told of them all the same", async () => {
  write("src/a.ts", "export const a: number = 1\n")
  const claude = await editor(process.pid, {})
  claude.tell("textDocument/didOpen", openB)
  assert.deepEqual(await claude.codes(B), [])
  write("src/a.ts", "export const a: string = 'x'\n")
  await sleep(2100)
  assert.deepEqual(await claude.codes(B), [2322])
  await claude.close()
  fs.rmSync(path.join(ROOT, "src/b.ts"))
})

test("a window unlike the last, or packages installed since, start another tsrs", async () => {
  const [before] = pids()
  const updated = await editor(process.pid, { ...WINDOW, textDocument: {} })
  const [later] = pids()
  assert.notEqual(later, before)
  assert.equal(servers(), 1)
  await updated.close()
  write("node_modules/.modules.yaml", "")
  const [code] = await tsc("-p", ".")
  assert.equal(code, 0)
  assert.notEqual(pids()[0], later)
  assert.equal(servers(), 1)
})

/** Once no tsrs serves the project, or `until` has come. */
const allGone = async (until: number): Promise<void> => {
  if (servers() === 0 || Date.now() >= until) return
  await sleep(100)
  await allGone(until)
}

test("its tsrs gives back what it frees at once", async () => {
  write("src/a.ts", "export const a: number = 1\n")
  assert.deepEqual(await tsc("-p", "."), [0, ""])
  const [pid] = pids()
  assert.ok(pid !== undefined)
  const environment = fs.readFileSync(`/proc/${pid}/environ`, "utf8").split("\0")
  assert.ok(environment.includes("MIMALLOC_PURGE_DELAY=0"))
})

test("it is gone once nothing has used it", async () => {
  await allGone(Date.now() + 15_000)
  assert.equal(servers(), 0)
})

/** A position in a text: its line and its character in it. */
const at = (line: number, character: number): { line: number; character: number } => ({
  line,
  character,
})

test("a change is made in the text as its range counts", () => {
  assert.equal(
    changed("a\r\nbc\nd", [{ range: { start: at(1, 1), end: at(2, 0) }, text: "X" }]),
    "a\r\nbXd",
  )
  assert.equal(changed("ab", [{ range: { start: at(0, 9), end: at(9, 0) }, text: "c" }]), "abc")
  assert.equal(changed("ab", [{ text: "whole" }]), "whole")
})

test("a file two clients hold is opened once and closed with the last", () => {
  const told = MutableRef.make<ReadonlyArray<string>>([])
  const open = documents((method) => {
    MutableRef.set(told, [...MutableRef.get(told), method])
  })
  const [one, two] = [{}, {}]
  const close = { textDocument: { uri: A } }
  open.heard(one, "textDocument/didOpen", opened("1"))
  open.heard(two, "textDocument/didOpen", opened("2"))
  open.heard(one, "textDocument/didClose", close)
  assert.deepEqual(MutableRef.get(told), ["textDocument/didOpen", "textDocument/didChange"])
  open.left(two)
  assert.equal(MutableRef.get(told).at(-1), "textDocument/didClose")
  assert.equal(open.heard(one, "textDocument/didSave", close), false)
})
