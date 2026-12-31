// `tsnlint --lsp` as a client meets it: the command itself in a process of its own, spoken to over
// its stdin and stdout, on a TypeScript 7 server it starts and on one its client hands over (a
// server the test starts, standing for the editor's).
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { after, test, type TestContext } from "node:test"
import { pathToFileURL } from "node:url"
import { programs } from "@tsnlint/common-tsrs"
import {
  createMessageConnection,
  StreamMessageReader,
  StreamMessageWriter,
  type MessageConnection,
} from "vscode-jsonrpc/node"
import { SESSION_REQUEST } from "./lsp.ts"

const BIN = path.resolve(import.meta.dirname, "../bin/tsnlint.js")

/** The project judged: `test/flag` on every `flagged()` call; a file saying `explode` fails it. */
const FOLDER = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "tsnlint-lsp-"))
after(() => {
  fs.rmSync(FOLDER, { recursive: true, force: true })
})
const FILES: Readonly<Record<string, string>> = {
  "package.json": JSON.stringify({ name: "fixture", type: "module" }),
  "tsconfig.json": JSON.stringify({ compilerOptions: { noEmit: true }, include: ["src"] }),
  "tsnlint.config.ts": `
const findingsIn = async (project, fileName) => {
  console.log("a rule set writing to the console")
  const file = await project.program.getSourceFile(fileName)
  if (file.text.includes("explode")) throw new Error("the rule failed")
  return [...file.text.matchAll(/flagged\\(\\)/gu)].map((found) => ({
    rule: "flag",
    fileName,
    start: file.getLineAndCharacterOfPosition(found.index),
    end: file.getLineAndCharacterOfPosition(found.index + found[0].length),
    message: "flagged",
  }))
}
export default [
  {
    name: "test",
    analysis: async (project) => ({
      findingsIn: (fileName) => findingsIn(project, fileName),
      findings: async () => [],
    }),
  },
]
`,
  "src/a.ts": "const flagged = () => 1\nflagged()\nexport {}\n",
  "src/b.ts": "export const explode = 1\n",
}
Object.entries(FILES).forEach(([file, text]) => {
  fs.mkdirSync(path.dirname(path.join(FOLDER, file)), { recursive: true })
  fs.writeFileSync(path.join(FOLDER, file), text)
})

const uriOf = (file: string): string => pathToFileURL(path.join(FOLDER, file)).href
const A = uriOf("src/a.ts")

/** Starts a language server and speaks to it, ended with the test. */
const started = (t: TestContext, command: string, args: ReadonlyArray<string>) => {
  const child = spawn(command, args, { cwd: FOLDER, stdio: ["pipe", "pipe", "ignore"] })
  const connection = createMessageConnection(
    new StreamMessageReader(child.stdout),
    new StreamMessageWriter(child.stdin),
  )
  connection.onRequest(() => null)
  connection.listen()
  const exited = new Promise<number | null>((resolve) => {
    child.once("exit", resolve)
  })
  t.after(async () => {
    connection.dispose()
    child.stdin.end()
    child.kill()
    await exited
  })
  return { child, connection, exited }
}

/** Initializes the server on `connection`; its answer. */
const initialized = async (
  connection: MessageConnection,
  initializationOptions?: unknown,
): Promise<unknown> => {
  const answer: unknown = await connection.sendRequest("initialize", {
    processId: process.pid,
    rootUri: pathToFileURL(FOLDER).href,
    capabilities: { textDocument: { diagnostic: {} } },
    initializationOptions,
  })
  await connection.sendNotification("initialized", {})
  return answer
}

/** Opens `src/a.ts` with `text`. */
const open = async (connection: MessageConnection, text: string): Promise<void> =>
  connection.sendNotification("textDocument/didOpen", {
    textDocument: { uri: A, languageId: "typescript", version: 1, text },
  })

/** The whole text of `src/a.ts` replaced. */
const change = async (
  connection: MessageConnection,
  version: number,
  text: string,
): Promise<void> =>
  connection.sendNotification("textDocument/didChange", {
    textDocument: { uri: A, version },
    contentChanges: [{ text }],
  })

const reportOf = async (
  connection: MessageConnection,
  uri: string,
  text?: string,
): Promise<unknown> =>
  connection.sendRequest("textDocument/diagnostic", { textDocument: { uri }, text })

/** A report of `test/flag` on each of `lines`, from 0. */
const flaggedOn = (...lines: ReadonlyArray<number>) => ({
  kind: "full",
  items: lines.map((line) => ({
    range: { start: { line, character: 0 }, end: { line, character: 9 } },
    message: "flagged",
    severity: 1,
    source: "test",
    code: "flag",
  })),
})

/**
 * The TypeScript 7 server itself (packages/common-tsrs links it beside `tsc`), not `tsc`, which
 * connects to the one the workspace shares: a test stops it, and its sessions must end with it.
 */
const OWN_SERVER = programs(import.meta.dirname).tsrs

/** An editor's own TypeScript 7 server with `src/a.ts` open, and the pipe of an API session on it. */
const editor = async (t: TestContext) => {
  const server = started(t, OWN_SERVER, ["--lsp", "--stdio"])
  await initialized(server.connection)
  await open(server.connection, FILES["src/a.ts"] ?? "")
  await reportOf(server.connection, A)
  const { pipe } = await server.connection.sendRequest<{ readonly pipe: string }>(
    "custom/initializeAPISession",
    {},
  )
  return { ...server, pipe }
}

const TIMEOUT = { timeout: 60_000 }

test("on a server it starts, unsaved text is judged as it changes", TIMEOUT, async (t) => {
  const { connection } = started(t, process.execPath, [BIN, "--lsp", "--stdio"])
  const answer = await initialized(connection)
  assert.match(JSON.stringify(answer), /"diagnosticProvider"/u)
  await open(connection, FILES["src/a.ts"] ?? "")
  assert.deepEqual(await reportOf(connection, A), flaggedOn(1))
  await change(connection, 2, "const flagged = () => 1\n\nflagged()\nflagged()\nexport {}\n")
  assert.deepEqual(await reportOf(connection, A), flaggedOn(2, 3))
  await change(connection, 3, "export {}\n")
  assert.deepEqual(await reportOf(connection, A), flaggedOn())
})

test("a rule set that fails answers an error, and the server goes on", TIMEOUT, async (t) => {
  const { connection } = started(t, process.execPath, [BIN, "--lsp"])
  await initialized(connection)
  await assert.rejects(reportOf(connection, uriOf("src/b.ts")), /src\/b\.ts: the rule failed/u)
  assert.deepEqual(await reportOf(connection, A), flaggedOn(1))
})

test("on its client's server, and on the one started after it", TIMEOUT, async (t) => {
  const { connection } = started(t, process.execPath, [BIN, "--lsp"])
  const answer = await initialized(connection, { session: "client" })
  // The client asks once its TypeScript has seen an edit: nothing for it to ask on its own.
  assert.doesNotMatch(JSON.stringify(answer), /diagnosticProvider/u)
  await assert.rejects(reportOf(connection, A), /tsnlint\/session first/u)

  const first = await editor(t)
  await connection.sendRequest(SESSION_REQUEST, { pipe: first.pipe })
  assert.deepEqual(await reportOf(connection, A), flaggedOn(1))

  // The editor's unsaved text, which its own server is sent and tsnlint told of.
  const edited = "const flagged = () => 1\n\n\nflagged()\nexport {}\n"
  await change(first.connection, 2, edited)
  await open(connection, edited)
  await reportOf(first.connection, A)
  assert.deepEqual(await reportOf(connection, A), flaggedOn(3))

  // The editor's server restarted: the old one gone, a session on the new one handed over.
  first.child.kill()
  await first.exited
  await assert.rejects(reportOf(connection, A))
  const second = await editor(t)
  await connection.sendRequest(SESSION_REQUEST, { pipe: second.pipe })
  assert.deepEqual(await reportOf(connection, A), flaggedOn(1))
})

test("a text given with the request is judged, before the server has it", TIMEOUT, async (t) => {
  const { connection } = started(t, process.execPath, [BIN, "--lsp"])
  await initialized(connection, { session: "client" })
  const { connection: server, pipe } = await editor(t)
  await connection.sendRequest(SESSION_REQUEST, { pipe })
  assert.deepEqual(await reportOf(connection, A), flaggedOn(1))

  // Nothing told the server: the text given is judged, and what the server holds left as it was.
  const written = "const flagged = () => 1\n\n\nflagged()\nexport {}\n"
  assert.deepEqual(await reportOf(connection, A, written), flaggedOn(3))
  assert.deepEqual(await reportOf(connection, A, "export {}\n"), flaggedOn())
  assert.deepEqual(await reportOf(connection, A), flaggedOn(1))

  // The server caught up: the same answer, off its own snapshot.
  await change(server, 2, written)
  await open(connection, written)
  await reportOf(server, A)
  assert.deepEqual(await reportOf(connection, A, written), flaggedOn(3))

  // A file it has not heard of, in the folder its tsconfig.json includes.
  const made = "const flagged = () => 1\nflagged()\nexport {}\n"
  assert.deepEqual(await reportOf(connection, uriOf("src/new.ts"), made), flaggedOn(1))
  assert.deepEqual(await reportOf(connection, A), flaggedOn(3))
})

test("it ends with its client", TIMEOUT, async (t) => {
  const asked = started(t, process.execPath, [BIN, "--lsp"])
  await initialized(asked.connection)
  await asked.connection.sendRequest("shutdown")
  await asked.connection.sendNotification("exit")
  assert.equal(await asked.exited, 0)

  const left = started(t, process.execPath, [BIN, "--lsp"])
  await initialized(left.connection, { session: "client" })
  left.child.stdin.end()
  assert.equal(await left.exited, 1)
})
