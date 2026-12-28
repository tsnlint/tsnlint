// `tsnlint --lsp`: the findings as a language server gives them, in a process of its own
// (2026-12-27, user: "i think tsnlint should have it's own process"), so rules that throw or take
// long hold up no editor's extension host. It answers `textDocument/diagnostic` with one file's
// findings, judged by the host the command line runs (session.ts), over the snapshots of a
// TypeScript 7 language server, which is one of two:
//
// - the client's own (`initializationOptions: { "session": "client" }`): the client hands over the
//   pipe of an API session on it with a `tsnlint/session` request, `{ pipe }`, and again each time
//   that server restarts. The client alone knows when its TypeScript has seen an edit, so it asks
//   for a file's findings itself once it has, and no diagnostics are advertised to it: a client
//   asking on its own schedule would be answered from the program before the edit.
// - one it starts (unset): TypeScript 7 as `tsnlint` finds it (typescript7.ts), sent the client's
//   documents as they change, so unsaved text is judged. It is asked for the file's report before a
//   judging: answering it, it has read every change sent before. Its own errors are not passed on.
//
// A `textDocument/diagnostic` may carry the file's `text` beside its `textDocument`, which is not in
// the protocol: for a client that knows the text before its TypeScript 7 server does, one passing on
// what another program just wrote. The file is judged as reading that (session.ts). A version
// before this one leaves it unread, and judges what the server holds.
//
// The protocol is on stdout, so what a rule set writes to the console goes to stderr. It ends with
// its client: on `exit`, or as its input closes.
import { spawn } from "node:child_process"
import type { Readable, Writable } from "node:stream"
import { fileURLToPath } from "node:url"
import { MutableRef } from "effect"
import {
  createMessageConnection,
  ErrorCodes,
  ResponseError,
  StreamMessageReader,
  StreamMessageWriter,
  type MessageConnection,
} from "vscode-jsonrpc/node"
import { ruleParts, type Finding } from "./finding.ts"
import { connect, type Session } from "./session.ts"
import { serverCommand } from "./typescript7.ts"

/** The request handing over an API session on the client's TypeScript 7 server: `{ pipe }`. */
export const SESSION_REQUEST = "tsnlint/session"

/** The files whose changes on disk the client is asked to report. */
const WATCHED = "**/*.{ts,tsx,mts,cts,js,jsx,json}"

/** `value`'s field at `keys`, none where one is missing. */
const at = (value: unknown, ...keys: ReadonlyArray<string>): unknown =>
  keys.reduce<unknown>(
    (from, key) => (typeof from === "object" && from !== null ? Reflect.get(from, key) : undefined),
    value,
  )

/** The path a `file:` URI names, none for another scheme's document (an unsaved one's). */
const fileOf = (uri: unknown): string | undefined =>
  typeof uri === "string" && uri.startsWith("file:") ? fileURLToPath(uri) : undefined

/** A finding as LSP's diagnostic: its rule set the source, its rule the code. */
const diagnostic = (finding: Finding) => ({
  range: { start: finding.start, end: finding.end },
  message: finding.message,
  // DiagnosticSeverity: 1 an error, 3 information.
  severity: finding.severity === "information" ? 3 : 1,
  ...ruleParts(finding.rule),
})

/** An error's message, for a log or an answer. */
const said = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** A TypeScript 7 server started here, for a client that hands over none. */
interface Own {
  readonly connection: MessageConnection
  /** An API session on it. */
  readonly session: Promise<Session>
}

/** Starts TypeScript 7 for the client whose `initialize` had `params`; `ended` runs should it end. */
const startOwn = (params: unknown, ended: () => void): Own => {
  const root = fileOf(at(params, "rootUri")) ?? process.cwd()
  const [command, args] = serverCommand(root)
  const child = spawn(command, args, { cwd: root, stdio: ["pipe", "pipe", "inherit"] })
  const connection = createMessageConnection(
    new StreamMessageReader(child.stdout),
    new StreamMessageWriter(child.stdin),
  )
  child.once("error", (error) => {
    process.stderr.write(`tsnlint: TypeScript 7 could not start (${command}): ${said(error)}\n`)
    ended()
  })
  child.once("exit", ended)
  // What a server asks its client (its settings, a progress to show): nothing to say.
  connection.onRequest(() => null)
  connection.listen()
  const session = (async (): Promise<Session> => {
    await connection.sendRequest("initialize", {
      processId: process.pid,
      rootUri: at(params, "rootUri") ?? null,
      workspaceFolders: at(params, "workspaceFolders") ?? null,
      capabilities: { textDocument: { diagnostic: {} } },
    })
    await connection.sendNotification("initialized", {})
    const opened: unknown = await connection.sendRequest("custom/initializeAPISession", {})
    const pipe = at(opened, "pipe")
    if (typeof pipe !== "string") throw new TypeError("TypeScript 7 opened no API session")
    return connect(pipe, { info: true })
  })()
  return { connection, session }
}

/** Serves the findings to the client on `input` and `output`, until it exits. */
export const serve = (input: Readable, output: Writable): void => {
  Reflect.set(globalThis, "console", new console.Console(process.stderr, process.stderr))
  const client = createMessageConnection(
    new StreamMessageReader(input),
    new StreamMessageWriter(output),
  )
  const session = MutableRef.make<Promise<Session> | undefined>(undefined)
  const own = MutableRef.make<Own | undefined>(undefined)
  const watches = MutableRef.make(false)
  const stopping = MutableRef.make(false)

  /** Ends the process, 1 unless the client had asked it to shut down (LSP's `exit`). */
  const end = (): void => {
    process.exit(MutableRef.get(stopping) ? 0 : 1)
  }

  /** The session the findings are read over, `next` from now on; the one before it closed. */
  const use = (next: Promise<Session>): void => {
    const before = MutableRef.get(session)
    MutableRef.set(session, next)
    // A failure is said to whoever asks for findings, and is no unhandled one meanwhile.
    void Promise.allSettled([next])
    if (before === undefined) return
    // Not waited for: the server it was on may be gone.
    void (async (): Promise<void> => {
      try {
        const held = await before
        await held.close()
      } catch {
        // Gone with its server, or never opened.
      }
    })()
  }

  /** Drops the kept trees of the document at `uri`, before anything asked after it is judged. */
  const forget = async (uri: unknown): Promise<void> => {
    const file = fileOf(uri)
    if (file === undefined) return
    try {
      const held = await MutableRef.get(session)
      held?.forget(file)
    } catch {
      // A session that failed to open keeps no trees; whoever asks for findings is told.
    }
  }

  client.onRequest("initialize", (params: unknown) => {
    const handed = at(params, "initializationOptions", "session") === "client"
    MutableRef.set(
      watches,
      at(params, "capabilities", "workspace", "didChangeWatchedFiles", "dynamicRegistration") ===
        true,
    )
    if (!handed) {
      const started = startOwn(params, end)
      MutableRef.set(own, started)
      use(started.session)
    }
    return {
      capabilities: {
        // Incremental: a change is passed on as it came, or only says a file's trees are stale.
        textDocumentSync: { openClose: true, change: 2 },
        ...(!handed && {
          diagnosticProvider: {
            identifier: "tsnlint",
            interFileDependencies: true,
            workspaceDiagnostics: false,
          },
        }),
      },
      serverInfo: { name: "tsnlint" },
    }
  })
  client.onNotification("initialized", async () => {
    if (!MutableRef.get(watches)) return
    try {
      await client.sendRequest("client/registerCapability", {
        registrations: [
          {
            id: "tsnlint-watched",
            method: "workspace/didChangeWatchedFiles",
            registerOptions: { watchers: [{ globPattern: WATCHED }] },
          },
        ],
      })
    } catch (error) {
      process.stderr.write(`tsnlint: files are not watched: ${said(error)}\n`)
    }
  })

  client.onRequest(SESSION_REQUEST, async (params: unknown) => {
    const pipe = at(params, "pipe")
    if (typeof pipe !== "string")
      throw new ResponseError(ErrorCodes.InvalidParams, `${SESSION_REQUEST} takes { pipe }`)
    const next = connect(pipe, { info: true })
    use(next)
    await next
    return null
  })

  // Every other notification: the client's documents and files as they change, the ones a server
  // started here is sent too.
  client.onNotification((method: string, params: unknown) => {
    if (method !== "workspace/didChangeWatchedFiles" && !method.startsWith("textDocument/did"))
      return
    const changes = at(params, "changes")
    const uris: ReadonlyArray<unknown> = Array.isArray(changes)
      ? changes.map((change: unknown) => at(change, "uri"))
      : [at(params, "textDocument", "uri")]
    uris.forEach((uri) => void forget(uri))
    const started = MutableRef.get(own)
    if (started === undefined) return
    void (async (): Promise<void> => {
      try {
        await started.session
        await started.connection.sendNotification(method, params)
      } catch {
        // A server that did not start has ended this process, or failed whoever asks.
      }
    })()
  })

  client.onRequest("textDocument/diagnostic", async (params: unknown) => {
    const uri = at(params, "textDocument", "uri")
    const file = fileOf(uri)
    if (file === undefined) return { kind: "full", items: [] }
    const held = MutableRef.get(session)
    if (held === undefined)
      throw new ResponseError(ErrorCodes.InvalidRequest, `no session: ${SESSION_REQUEST} first`)
    try {
      const judging = await held
      await MutableRef.get(own)?.connection.sendRequest("textDocument/diagnostic", {
        textDocument: { uri },
      })
      const text = at(params, "text")
      const findings = await judging.findingsIn(file, typeof text === "string" ? text : undefined)
      return { kind: "full", items: findings.map(diagnostic) }
    } catch (error) {
      throw new ResponseError(ErrorCodes.InternalError, `${file}: ${said(error)}`)
    }
  })

  client.onRequest("shutdown", () => {
    MutableRef.set(stopping, true)
    return null
  })
  client.onNotification("exit", end)
  client.onClose(end)
  client.listen()
}
