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
import fs from "node:fs"
import { createServer, type Socket } from "node:net"
import path from "node:path"
import { setTimeout as sleep } from "node:timers/promises"
import * as MutableRef from "effect/MutableRef"
import { programIn, socketOf } from "#/workspace"
import { instance, type Instance } from "./instance.mts"
import { locked } from "./lock.mts"
import { reader, type Message } from "./messages.mts"
import { keepWindow, lastWindow, profileOf, same, watches, type Profile } from "./profile.mts"

/** How long the instance is kept with nothing using it. */
const IDLE_MS = Number(process.env.TSRS_IDLE_MS ?? 60_000)

/** How long a session asked for in a VS Code window waits for the first window ever to connect. */
const WINDOW_MS = 60_000

/** How often that session looks for the window. */
const WINDOW_LOOK_MS = 100

const home = process.argv[2] ?? ""
const root = path.resolve(home, "../..")
const tsrs = programIn(home)

/** Once a VS Code window has connected, ever; an error by `until`. */
const windowKnown = async (until: number): Promise<void> => {
  if (lastWindow(home) !== undefined) return
  if (Date.now() > until) throw new Error("VS Code's TypeScript extension did not start")
  await sleep(WINDOW_LOOK_MS)
  await windowKnown(until)
}

/** What serves the connections, and what it holds: them, the instance, the idle timer, whose turn. */
const serving = (): {
  readonly serve: (socket: Socket) => void
  readonly rest: () => void
} => {
  const connected = MutableRef.make<ReadonlySet<Socket>>(new Set())
  const current = MutableRef.make<Instance | undefined>(undefined)
  const idle = MutableRef.make<NodeJS.Timeout | undefined>(undefined)
  const turn = MutableRef.make<Promise<unknown>>(Promise.resolve())

  /** An instance started as `profile` has it, in place of the one before. */
  const start = (profile: Profile): Instance => {
    MutableRef.get(current)?.retire()
    const started: Instance = instance(tsrs, root, profile, () => {
      if (MutableRef.get(current) === started) MutableRef.set(current, undefined)
    })
    MutableRef.set(current, started)
    return started
  }

  /** One after another, so that no two that ask at once start an instance each. */
  const inTurn = async <A,>(choose: () => Promise<A>): Promise<A> => {
    const before = MutableRef.get(turn)
    const chosen = (async (): Promise<A> => {
      await before
      return choose()
    })()
    MutableRef.set(
      turn,
      (async (): Promise<void> => {
        try {
          await chosen
        } catch {
          // * The next in turn goes on all the same.
        }
      })(),
    )
    return chosen
  }

  /** The instance that runs, else one started as the last window would. */
  const running = async (): Promise<Instance> =>
    inTurn(async () => {
      const used = MutableRef.get(current)
      return used !== undefined && (await used.current()) && used === MutableRef.get(current)
        ? used
        : start(lastWindow(home) ?? profileOf({}))
    })

  /** The instance for a language client: the one that runs, unless a window does not fit it. */
  const forClient = async (profile: Profile): Promise<Instance> => {
    if (!watches(profile)) return running()
    return inTurn(async () => {
      const last = lastWindow(home)
      if (last === undefined || !same(last, profile)) keepWindow(home, profile)
      const used = MutableRef.get(current)
      return used !== undefined && (await used.fits(profile)) && used === MutableRef.get(current)
        ? used
        : start(profile)
    })
  }

  /** A language client served, its first messages kept until `initialize` has chosen its instance. */
  const speak = (socket: Socket): ((chunk: Buffer) => void) => {
    const chosen = MutableRef.make<Promise<(message: Message) => void> | undefined>(undefined)
    return reader((message) => {
      const taking =
        MutableRef.get(chosen) ??
        (async () => {
          const profile = profileOf(message.params)
          const used = await forClient(profile)
          return used.client(socket, profile)
        })()
      MutableRef.set(chosen, taking)
      void taking.then((take) => {
        take(message)
      })
    })
  }

  const rest = (): void => {
    clearTimeout(MutableRef.get(idle))
    if (MutableRef.get(connected).size > 0) return
    MutableRef.set(
      idle,
      setTimeout(() => {
        MutableRef.get(current)?.stop()
        process.exit(0)
      }, IDLE_MS),
    )
  }

  /** The session asked for on `socket` answered with its socket's path, or what failed. */
  const answer = async (socket: Socket, inWindow: boolean): Promise<void> => {
    try {
      if (inWindow) await windowKnown(Date.now() + WINDOW_MS)
      const used = await running()
      socket.write(`${JSON.stringify({ pipe: await used.session(socket, inWindow) })}\n`)
    } catch (error) {
      socket.end(`${JSON.stringify({ error: String(error) })}\n`)
    }
  }

  const serve = (socket: Socket): void => {
    MutableRef.set(connected, new Set([...MutableRef.get(connected), socket]))
    clearTimeout(MutableRef.get(idle))
    socket.on("error", () => undefined)
    // * It is counted as used from here on, which the client waits to hear (connect/reach.mts).
    socket.write("ready\n")
    socket.once("close", () => {
      MutableRef.set(
        connected,
        new Set([...MutableRef.get(connected)].filter((one) => one !== socket)),
      )
      rest()
    })
    const asked = MutableRef.make(Buffer.alloc(0))
    const first = (chunk: Buffer): void => {
      const said = Buffer.concat([MutableRef.get(asked), chunk])
      MutableRef.set(asked, said)
      const end = said.indexOf("\n")
      if (end === -1) return
      socket.off("data", first)
      const wanted = said.toString("utf8", 0, end)
      if (wanted === "lsp") {
        const take = speak(socket)
        take(said.subarray(end + 1))
        socket.on("data", take)
        return
      }
      socket.resume()
      void answer(socket, wanted === "window-session")
    }
    socket.on("data", first)
  }

  return { serve, rest }
}

const { serve, rest } = serving()
const file = socketOf(home)
fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
if (!(await locked(`${file}.lock`))) process.exit(0)
fs.rmSync(file, { force: true })
createServer(serve).listen(file, rest)
