// The workspace's one tsrs for ESLint: typescript-eslint's native backend always works on an
// API session of it, in VS Code's ESLint server, in a terminal and in CI alike, and starts no server of
// its own. The session comes from what stands where TypeScript 7's executable is
// (connect/tsc.mts, `--session`); where that is not in place, linting types fails.
//
// TypeScript 7.1.2's synchronous client, the one ESLint's rules can wait on, refuses sockets
// ("Socket connections are not yet supported in the sync client"), so the session is reached
// through a bridge (`bridge`), the transport the synchronous client takes (its `transport`
// option): a worker holding TypeScript 7's async client on the session's socket
// (worker.mts), the main thread waiting on a shared flag for each answer.
import path from "node:path"
import { MessageChannel, receiveMessageOnPort, Worker } from "node:worker_threads"
import type { SyncTransport } from "@typescript/native/sync/transport"

/** The worker beside this file: its source, or the JavaScript it is published as. */
const WORKER = `worker${path.extname(import.meta.filename)}`

/** How long the session may take: the tsrs may be starting, or VS Code's not yet on it. */
const OPEN_MS = 65_000

/** How long closing the session may take. */
const CLOSE_MS = 5000

/** How long one request may take before the session counts as gone. */
const REQUEST_MS = 120_000

/** What the worker answers: a request's result, or what failed (`gone` when the session is). */
type Answer =
  { readonly result: unknown } | { readonly error: string; readonly gone?: boolean | undefined }

/** The session's server went away: typescript-eslint's backend starts again (the patch's code). */
export class NativeServerGoneError extends Error {
  override name = "NativeServerGoneError"
  readonly code = "ERR_NATIVE_SERVER_GONE"
}

/** Whether this process is VS Code's ESLint server (dbaeumer.vscode-eslint's eslintServer.js). */
const inVSCodeEslintServer = (): boolean =>
  path.basename(process.argv[1] ?? "") === "eslintServer.js"

/**
 * Whether this runs inside a VS Code window: its ESLint server, or claude-link's lint worker, which
 * says so (TSRS_IN_WINDOW). Its session lasts as long as the window, so it is ended where
 * another tsrs takes over, and asked for again.
 */
const inWindow = (): boolean => inVSCodeEslintServer() || process.env.TSRS_IN_WINDOW !== undefined

/** Whether a message is one of the worker's answers. */
const isAnswer = (message: unknown): message is Answer =>
  typeof message === "object" && message !== null && ("result" in message || "error" in message)

/** Whether the worker's answer is a failure. */
const failed = (
  answer: Answer,
): answer is { readonly error: string; readonly gone?: boolean | undefined } => "error" in answer

/** A synchronous transport over an API session of the workspace's tsrs. */
export const bridge = (): SyncTransport => {
  const shared = new SharedArrayBuffer(4)
  const flag = new Int32Array(shared)
  const channel = new MessageChannel()
  const worker = new Worker(new URL(WORKER, import.meta.url), {
    workerData: { shared, port: channel.port2 },
    transferList: [channel.port2],
  })
  worker.unref()
  /** `message` sent to the worker, its answer waited for up to `ms`. */
  const call = (message: object, ms: number): Answer => {
    Atomics.store(flag, 0, 0)
    channel.port1.postMessage(message)
    if (Atomics.wait(flag, 0, 0, ms) === "timed-out") {
      return {
        error: `the workspace's tsrs did not answer within ${String(ms / 1000)} s`,
        gone: true,
      }
    }
    const received = receiveMessageOnPort(channel.port1)
    const posted: unknown = received?.message
    return isAnswer(posted) ? posted : { error: "the bridge's worker answered nothing", gone: true }
  }
  const opened = call({ kind: "open", inWindow: inWindow() }, OPEN_MS)
  if (failed(opened)) {
    void worker.terminate()
    throw new Error(`ESLint reached no session of the workspace's tsrs: ${opened.error}`)
  }
  /** A request's result, or what failed thrown: gone, or refused by the server. */
  const request = (kind: "text" | "binary", method: string, payload: unknown): unknown => {
    const answer = call({ kind, method, payload }, REQUEST_MS)
    if (!failed(answer)) return answer.result
    throw answer.gone === true
      ? new NativeServerGoneError(`${method}: ${answer.error}`)
      : new Error(`${method}: ${answer.error}`)
  }
  return {
    lastBytesSent: 0,
    lastBytesReceived: 0,
    requestSync: (method, payload) => String(request("text", method, payload)),
    requestBinarySync: (method, payload) => {
      const result = request("binary", method, payload)
      if (result instanceof Uint8Array) return result
      throw new TypeError(`${method}: the bridge's worker answered no bytes`)
    },
    close: () => {
      call({ kind: "close" }, CLOSE_MS)
      void worker.terminate()
    },
  }
}

/**
 * The API options typescript-eslint's native backend starts with (`EXPERIMENTAL_backend.api`, the
 * patch's hook): a session on the workspace's tsrs.
 */
export const apiOptions = (): { readonly transport: SyncTransport } => ({ transport: bridge() })
