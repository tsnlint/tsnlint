// The workspace's one tsrs, held by a process of its own that everything reaches over a socket. Started by whatever
// asks first and gone once nothing has used it for IDLE_MS.
//
// It greets each connection with a line. The first line it is sent says what it wants: `session`, answered with the path of an API
// session's socket, held for as long as the connection is; `window-session`, the same for what runs in
// a VS Code window and lasts as long (its ESLint server); or `lsp`, the rest of it being the language
// server protocol. A VS Code window joins the instance that runs. Another is started only for a window unlike the last (the extension was
// updated, or it is the first ever) or once packages were installed with no window there; the one
// before finishes what it was doing and ends.
//
//   node server.mts <workspace>/node_modules/.typescript7
import { createServer, type Socket } from "node:net"
import fs from "node:fs"
import path from "node:path"
import { instance, type Instance } from "./instance.mts"
import { keepWindow, lastWindow, profileOf, same, watches, type Profile } from "./profile.mts"
import { locked } from "./lock.mts"
import { reader, type Message } from "./messages.mts"
import { programIn, socketOf } from "../workspace.mts"

/** How long the instance is kept with nothing using it. */
const IDLE_MS = Number(process.env.TSRS_IDLE_MS ?? 60_000)

/** How long a session asked for in a VS Code window waits for the first window ever to connect. */
const WINDOW_MS = 60_000

const home = process.argv[2] ?? ""
const root = path.resolve(home, "../..")
const tsrs = programIn(home)
const connected = new Set<Socket>()
let current: Instance | undefined
let idle: NodeJS.Timeout | undefined

/** An instance started as `profile` has it, in place of the one before. */
const start = (profile: Profile): Instance => {
  current?.retire()
  const started: Instance = instance(tsrs, root, profile, () => {
    if (current === started) current = undefined
  })
  current = started
  return started
}

/** One after another, so that no two that ask at once start an instance each. */
let turn: Promise<unknown> = Promise.resolve()
const inTurn = async <A,>(choose: () => Promise<A>): Promise<A> => {
  const chosen = turn.then(choose)
  turn = chosen.catch(() => undefined)
  return chosen
}

/** The instance that runs, else one started as the last window would. */
const running = async (): Promise<Instance> =>
  inTurn(async () => {
    const used = current
    if (used !== undefined && (await used.current()) && used === current) return used
    return start(lastWindow(home) ?? profileOf({}))
  })

/** The instance for a language client: the one that runs, unless a window does not fit it. */
const forClient = async (profile: Profile): Promise<Instance> => {
  if (!watches(profile)) return running()
  return inTurn(async () => {
    const last = lastWindow(home)
    if (last === undefined || !same(last, profile)) keepWindow(home, profile)
    const used = current
    if (used !== undefined && (await used.fits(profile)) && used === current) return used
    return start(profile)
  })
}

/** A language client served, its first messages kept until `initialize` has chosen its instance. */
const speak = (socket: Socket): ((chunk: Buffer) => void) => {
  let chosen: Promise<(message: Message) => void> | undefined
  return reader((message) => {
    chosen ??= (async () => {
      const profile = profileOf(message.params)
      const used = await forClient(profile)
      return used.client(socket, profile)
    })()
    void chosen.then((take) => {
      take(message)
    })
  })
}

const rest = (): void => {
  clearTimeout(idle)
  if (connected.size > 0) return
  idle = setTimeout(() => {
    current?.stop()
    process.exit(0)
  }, IDLE_MS)
}

const serve = (socket: Socket): void => {
  connected.add(socket)
  clearTimeout(idle)
  socket.on("error", () => undefined)
  // * It is counted as used from here on, which the client waits to hear (connect/reach.mts).
  socket.write("ready\n")
  socket.once("close", () => {
    connected.delete(socket)
    rest()
  })
  let asked = Buffer.alloc(0)
  const first = (chunk: Buffer): void => {
    asked = Buffer.concat([asked, chunk])
    const end = asked.indexOf("\n")
    if (end === -1) return
    socket.off("data", first)
    if (asked.toString("utf8", 0, end) === "lsp") {
      const take = speak(socket)
      take(asked.subarray(end + 1))
      socket.on("data", take)
      return
    }
    socket.resume()
    const inWindow = asked.toString("utf8", 0, end) === "window-session"
    void (async () => {
      try {
        const until = Date.now() + WINDOW_MS
        while (inWindow && lastWindow(home) === undefined) {
          if (Date.now() > until) throw new Error("VS Code's TypeScript extension did not start")
          await new Promise((later) => setTimeout(later, 100))
        }
        const used = await running()
        socket.write(`${JSON.stringify({ pipe: await used.session(socket, inWindow) })}\n`)
      } catch (error) {
        socket.end(`${JSON.stringify({ error: String(error) })}\n`)
      }
    })()
  }
  socket.on("data", first)
}

const file = socketOf(home)
fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
if (!(await locked(`${file}.lock`))) process.exit(0)
fs.rmSync(file, { force: true })
createServer(serve).listen(file, rest)
