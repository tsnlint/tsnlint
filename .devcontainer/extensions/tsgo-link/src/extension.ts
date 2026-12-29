// TSGo Link: the editor's TypeScript 7 server, the one the editor already runs (Effect's build),
// made available to processes that cannot ask VS Code for it themselves. VS Code's ESLint server is
// one: it gets API sessions on that server (sessions.ts, on 127.0.0.1:8793/session), so
// typescript-eslint's typed rules read the editor's program and start no server of their own.
//
// The rules on TypeScript 7 were judged and shown here too: they are the tsnlint extension's now,
// which asks the TypeScript 7 extension for its session itself.
import * as vscode from "vscode"
import type { ExtensionAPI, TypeScriptSDK } from "@typescript/native/vscode"
import { MutableRef } from "effect"
import { serveSessions } from "./sessions.ts"

/** The TypeScript 7 extension, whose activation answers its API. */
const TYPESCRIPT_7 = "typescriptteam.native-preview"

/** What runs once the TypeScript extension is there: its server followed, sessions on it handed out. */
async function start(
  context: vscode.ExtensionContext,
  log: vscode.LogOutputChannel,
  typescript: vscode.Extension<ExtensionAPI>,
): Promise<void> {
  const api = await typescript.activate()
  /** The TypeScript 7 server's SDK, once it started: the sessions handed out are on it. */
  const server = MutableRef.make<TypeScriptSDK | undefined>(undefined)
  context.subscriptions.push(
    api.onLanguageServerInitialized((sdk) => {
      log.info(`TypeScript ${sdk.version} server initialized`)
      MutableRef.set(server, sdk)
    }),
    serveSessions(() => {
      const sdk = MutableRef.get(server)
      return {
        open: sdk === undefined ? undefined : async () => sdk.initializeAPIConnection(),
        roots: (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath),
      }
    }, log),
  )
}

/**
 * Starts once the TypeScript extension is there. In a new container it may be installed after the
 * window has started: this extension comes from the image, that one from the marketplace. So it is
 * waited for, and no `extensionDependencies`, for which VS Code would leave this one off until a
 * reload.
 */
export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const log = vscode.window.createOutputChannel("TSGo Link", { log: true })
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
