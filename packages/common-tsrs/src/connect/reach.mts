// How a program reaches the workspace's one tsrs (server/server.mts), starting it when nothing has.
import { spawn } from "node:child_process"
import fs from "node:fs"
import { connect, type Socket } from "node:net"
import path from "node:path"
import { socketOf } from "../workspace.mts"

/** How long the instance may take to be there. */
const START_MS = 30_000

/**
 * A connection to `file`, or undefined when nothing answers there. It is one once the instance has
 * greeted it: an instance that was ending as it was reached closes it unread instead.
 */
const reached = async (file: string): Promise<Socket | undefined> =>
  new Promise((resolve) => {
    const socket = connect(file)
    const none = (): void => {
      resolve(undefined)
    }
    socket.once("error", none)
    socket.once("close", none)
    socket.once("data", () => {
      socket.off("error", none)
      socket.off("close", none)
      resolve(socket)
    })
  })

const start = (home: string): void => {
  const log = fs.openSync(path.join(home, "tsrs.log"), "a")
  const server = path.join(
    import.meta.dirname,
    `../server/server${path.extname(import.meta.filename)}`,
  )
  spawn(process.execPath, [server, home], {
    cwd: path.resolve(home, "../.."),
    detached: true,
    stdio: ["ignore", log, log],
  }).unref()
  fs.closeSync(log)
}

/** A connection to the instance of `home`, which is started when it does not run. */
export const linked = async (home: string): Promise<Socket> => {
  const file = socketOf(home)
  const until = Date.now() + START_MS
  for (let tries = 0; Date.now() < until; tries += 1) {
    const socket = await reached(file)
    if (socket !== undefined) return socket
    // * Started again each second: the one before may have been ending as it was found running.
    if (tries % 20 === 0) start(home)
    await new Promise((later) => setTimeout(later, 50))
  }
  throw new Error(
    `the workspace's tsrs did not start within ${String(START_MS / 1000)} s: ${path.join(home, "tsrs.log")}`,
  )
}

/**
 * An API session on the instance: its socket's path, and what lets go of it. `inWindow` is one
 * that lasts as long as a VS Code window, and ends with the instance for one on the next.
 */
export const session = async (
  home: string,
  inWindow = false,
): Promise<{ pipe: string; close: () => void }> => {
  const socket = await linked(home)
  socket.write(inWindow ? "window-session\n" : "session\n")
  const line = await new Promise<string>((resolve, reject) => {
    let said = ""
    socket.on("data", (chunk: Buffer) => {
      said += chunk.toString()
      if (said.includes("\n")) resolve(said)
    })
    socket.once("error", () => undefined)
    socket.once("close", () => {
      reject(new Error("the workspace's tsrs ended before it answered"))
    })
  })
  const { pipe, error } = JSON.parse(line) as { readonly pipe?: string; readonly error?: string }
  if (pipe === undefined) throw new Error(error ?? "the workspace's tsrs handed out no session")
  return { pipe, close: () => socket.destroy() }
}
