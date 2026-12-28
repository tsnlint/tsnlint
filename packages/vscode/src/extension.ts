// tsnlint in VS Code: the findings of the workspace's own tsnlint, judged in a process of its own
// (`tsnlint --lsp`, @tsnlint/core's lsp.ts) over the program the editor's TypeScript 7 server
// already holds, so no second one is started and no rule runs in the extension host.
//
// A tsnlint is started for the first file it judges (servers.ts says which) and serves every file
// of the packages that have it installed. It is handed an API session on the TypeScript 7 server,
// asked of the TypeScript 7 extension's API: once it runs, once it runs again after a crash
// (vscode-languageclient starts it again), and each time the TypeScript 7 server restarts.
//
// Each report the TypeScript 7 server answers for a file has the file judged, never before: by then
// that server has read the edit, so the findings are the edited text's. The report itself is passed
// on as it came, never held up for them. The files shown are judged as a server starts. The tsnlint
// output channel has each judging's findings and time.
import path from "node:path"
import * as vscode from "vscode"
import { MutableHashMap, MutableRef, Option } from "effect"
import {
  CloseAction,
  ErrorAction,
  LanguageClient,
  RevealOutputChannelOn,
  State,
  type ErrorHandler,
  type LanguageClientOptions,
} from "vscode-languageclient/node"
import type { ExtensionAPI, TypeScriptSDK } from "@typescript/native/vscode"
import { configFolderAbove, installedFor, type Tsnlint } from "./servers.ts"

/** The TypeScript 7 extension, whose activation answers its API. */
const TYPESCRIPT_7 = "typescriptteam.native-preview"

/** The files the rules judge. */
const TYPESCRIPT = /\.(?:cts|mts|ts|tsx)$/u

/** A finding as the server answers it, an LSP diagnostic with its rule set's name and its rule's. */
interface Item {
  readonly range: {
    readonly start: { readonly line: number; readonly character: number }
    readonly end: { readonly line: number; readonly character: number }
  }
  readonly message: string
  readonly severity: number
  readonly source: string
  readonly code: string
}

/** LSP's DiagnosticSeverity of information; an error is 1. */
const INFORMATION = 3

/** A running tsnlint. */
interface Server {
  readonly client: LanguageClient
  /** Its first start. */
  readonly started: Promise<void>
  /** The session it was last handed. */
  readonly linked: MutableRef.MutableRef<Promise<void>>
}

/** A finding as VS Code's diagnostic. */
const diagnostic = ({ range, message, severity, source, code }: Item) => {
  const made = new vscode.Diagnostic(
    new vscode.Range(range.start.line, range.start.character, range.end.line, range.end.character),
    message,
    severity === INFORMATION
      ? vscode.DiagnosticSeverity.Information
      : vscode.DiagnosticSeverity.Error,
  )
  made.source = source
  made.code = code
  return made
}

/** What runs once the TypeScript 7 extension is there. */
async function start(
  context: vscode.ExtensionContext,
  log: vscode.LogOutputChannel,
  typescript: vscode.Extension<ExtensionAPI>,
): Promise<void> {
  const api = await typescript.activate()
  const collection = vscode.languages.createDiagnosticCollection("tsnlint")
  /** The TypeScript 7 server's SDK, once it started. */
  const sdk = MutableRef.make<TypeScriptSDK | undefined>(undefined)
  /** The tsnlints started, by their command. */
  const servers = MutableHashMap.empty<string, Server>()
  /** The config folders said to have no tsnlint installed, each said once. */
  const missing = MutableHashMap.empty<string, true>()
  /** The latest judging asked for each document: an older one finishing later is dropped. */
  const latest = MutableHashMap.empty<string, number>()
  const asked = MutableRef.make(0)

  /** Hands `client` a session on the TypeScript 7 server as it runs now. */
  const link = async (client: LanguageClient): Promise<void> => {
    const pipe = await MutableRef.get(sdk)?.initializeAPIConnection()
    if (pipe !== undefined) await client.sendRequest("tsnlint/session", { pipe })
  }

  /** The tsnlint `found`, started. */
  const startOf = ({ bin, version }: Tsnlint): Server => {
    log.info(`tsnlint ${version}: ${bin}`)
    // One that ran is started again after a crash, a few times (the client's own handler); one that
    // never did, a version without --lsp, is not: it would fail each time.
    const ran = MutableRef.make<ErrorHandler | undefined>(undefined)
    const options: LanguageClientOptions = {
      errorHandler: {
        error: async (error, message, count) =>
          MutableRef.get(ran)?.error(error, message, count) ?? { action: ErrorAction.Continue },
        closed: async () =>
          MutableRef.get(ran)?.closed() ?? { action: CloseAction.DoNotRestart, handled: true },
      },
      initializationFailedHandler: () => false,
      documentSelector: [
        { scheme: "file", language: "typescript" },
        { scheme: "file", language: "typescriptreact" },
      ],
      initializationOptions: { session: "client" },
      outputChannel: log,
      revealOutputChannelOn: RevealOutputChannelOn.Never,
    }
    const client = new LanguageClient(
      "tsnlint",
      "tsnlint",
      {
        // The extension host's own Node, as an executable for Electron too.
        command: process.execPath,
        args: [bin, "--lsp"],
        options: { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } },
      },
      options,
    )
    const linked = MutableRef.make(Promise.resolve())
    context.subscriptions.push(
      client.onDidChangeState(({ newState }) => {
        if (newState !== State.Running) return
        if (MutableRef.get(ran) === undefined)
          MutableRef.set(ran, client.createDefaultErrorHandler())
        relink({ client, linked })
        judgeShown()
      }),
    )
    const started = (async (): Promise<void> => {
      try {
        await client.start()
      } catch (error) {
        log.error(
          `tsnlint ${version} did not start as a language server (${String(error)}). A version without --lsp is too old: update @tsnlint/core, then run "tsnlint: Restart tsnlint".`,
        )
        throw error
      }
    })()
    // A failure is said above, and whoever asks this server for findings gets none.
    void Promise.allSettled([started])
    return { client, started, linked }
  }

  /** A new session handed to a server, for whatever it is asked from now on. */
  const relink = ({ client, linked }: Pick<Server, "client" | "linked">): void => {
    const next = (async (): Promise<void> => {
      try {
        await link(client)
      } catch (error) {
        log.error(`no session on the TypeScript 7 server: ${String(error)}`)
      }
    })()
    MutableRef.set(linked, next)
  }

  /** The server judging `file`, started if it is the first it judges; none where none does. */
  const serverFor = (file: string): Server | undefined => {
    const folder = configFolderAbove(path.dirname(file))
    if (folder === undefined) return undefined
    const found = installedFor(folder)
    if (found === undefined) {
      if (!MutableHashMap.has(missing, folder))
        log.warn(`${folder} has a tsnlint.config.ts, but no @tsnlint/core is installed for it`)
      MutableHashMap.set(missing, folder, true)
      return undefined
    }
    return Option.getOrElse(MutableHashMap.get(servers, found.bin), () => {
      const made = startOf(found)
      MutableHashMap.set(servers, found.bin, made)
      return made
    })
  }

  /**
   * The findings of `file` on the TypeScript 7 server's current program, as reading `text` when that
   * is given; none where none judges it.
   */
  const findingsOf = async (
    file: string,
    text?: string,
  ): Promise<ReadonlyArray<Item> | undefined> => {
    if (MutableRef.get(sdk) === undefined) return undefined
    const server = serverFor(file)
    if (server === undefined) return undefined
    try {
      await server.started
    } catch {
      return undefined
    }
    // Crashed, and not running again yet: it judges the files shown once it is.
    if (!server.client.isRunning()) return undefined
    await MutableRef.get(server.linked)
    const report = await server.client.sendRequest<{ readonly items: ReadonlyArray<Item> }>(
      "textDocument/diagnostic",
      { textDocument: { uri: vscode.Uri.file(file).toString() }, text },
    )
    return report.items
  }

  /** The document at `uri` judged, its findings shown unless a newer judging was asked for. */
  const judge = async (uri: string): Promise<void> => {
    const turn = MutableRef.incrementAndGet(asked)
    MutableHashMap.set(latest, uri, turn)
    const started = performance.now()
    const { fsPath } = vscode.Uri.parse(uri)
    try {
      const found = await findingsOf(fsPath)
      if (found === undefined || Option.getOrUndefined(MutableHashMap.get(latest, uri)) !== turn)
        return
      collection.set(vscode.Uri.parse(uri), found.map(diagnostic))
      log.info(
        `${fsPath}: ${String(found.length)} findings, ${(performance.now() - started).toFixed(0)} ms`,
      )
    } catch (error) {
      log.error(`${fsPath}: ${String(error)}`)
    }
  }

  /** The files shown, judged now: their findings wait for no report. */
  const judgeShown = (): void => {
    vscode.window.visibleTextEditors
      .map((editor) => editor.document.uri)
      .filter(({ scheme, path: file }) => scheme === "file" && TYPESCRIPT.test(file))
      .forEach((uri) => void judge(uri.toString()))
  }

  /** Every tsnlint stopped. */
  const stopAll = async (): Promise<void> => {
    const running = [...MutableHashMap.values(servers)]
    MutableHashMap.clear(servers)
    await Promise.allSettled(running.map(async ({ client }) => client.stop()))
  }

  context.subscriptions.push(
    api.onLanguageServerInitialized((current) => {
      log.info(`TypeScript ${current.version} server initialized`)
      MutableRef.set(sdk, current)
      MutableHashMap.forEach(servers, (server) => {
        // One still starting is handed its session as it runs.
        if (server.client.isRunning()) relink(server)
      })
      judgeShown()
    }),
    api.registerLspMiddleware("textDocument/diagnostic", (result, { params }) => {
      const { uri } = params.textDocument
      if (uri.startsWith("file:") && TYPESCRIPT.test(uri)) void judge(uri)
      return result
    }),
    collection,
    vscode.workspace.onDidCloseTextDocument(({ uri }) => {
      MutableHashMap.remove(latest, uri.toString())
      collection.delete(uri)
    }),
    vscode.commands.registerCommand("tsnlint.restart", async () => {
      await stopAll()
      MutableHashMap.clear(missing)
      collection.clear()
      judgeShown()
    }),
    // A file judged on asking, for another extension: the same analysis as the editor's, of any
    // file the TypeScript 7 server holds, a tab showing it or not; as reading `text` when the
    // extension gives one, a text the server may not have read yet. Each finding in
    // @tsnlint/core's own shape (`Finding`).
    vscode.commands.registerCommand("tsnlint.findings", async (file: unknown, text: unknown) => {
      const found =
        typeof file === "string"
          ? await findingsOf(file, typeof text === "string" ? text : undefined)
          : undefined
      return (found ?? []).map(({ range, message, severity, source, code }) => ({
        rule: `${source}/${code}`,
        fileName: file,
        ...range,
        message,
        ...(severity === INFORMATION && { severity: "information" }),
      }))
    }),
    { dispose: () => void stopAll() },
  )
}

/**
 * Starts once the TypeScript 7 extension is there, which a new container may install after the
 * window has started: waited for, and no `extensionDependencies`, for which VS Code would leave
 * this one off until a reload.
 */
export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const log = vscode.window.createOutputChannel("tsnlint", { log: true })
  context.subscriptions.push(log)
  const installed = vscode.extensions.getExtension<ExtensionAPI>(TYPESCRIPT_7)
  if (installed !== undefined) {
    await start(context, log, installed)
    return
  }
  log.info(`${TYPESCRIPT_7} is not installed yet: waiting for it`)
  const startLate = async (added: vscode.Extension<ExtensionAPI>): Promise<void> => {
    try {
      await start(context, log, added)
    } catch (error) {
      log.error(`could not start: ${String(error)}`)
    }
  }
  const waiting = vscode.extensions.onDidChange(() => {
    const added = vscode.extensions.getExtension<ExtensionAPI>(TYPESCRIPT_7)
    if (added === undefined) return
    waiting.dispose()
    void startLate(added)
  })
  context.subscriptions.push(waiting)
}
