// One tsrs, running as a language server, and everything on it: the language clients that speak to
// it (VS Code, Claude Code's relay) and the API sessions it hands out (`tsc`, ESLint, tsnlint,
// react-runtime-lint). It is started as the last VS Code window would start it (profile.mts), so a
// window joins it as it runs: what it registered is passed on to the window, and what changed on disk
// with no window there is told it (files.mts).
import { spawn } from "node:child_process"
import type { Socket } from "node:net"
import { pathToFileURL } from "node:url"
import * as MutableRef from "effect/MutableRef"
import { field, withEntry, withoutEntry } from "#/values"
import { documents } from "./documents.mts"
import { files } from "./files.mts"
import { framed, reader, type Message } from "./messages.mts"
import { same, watches, type Profile } from "./profile.mts"

/** A language client, a `window` being one that reports the files that change on disk. */
interface Client {
  readonly send: (message: Message) => void
  readonly window: boolean
}

/** What tsrs asks its client to report: kept, for the windows that join later. */
interface Registration {
  readonly id: string
}

/** One tsrs and what is on it. */
export interface Instance {
  /** Whether a window like `other` can join it: started with the same, and its packages the same. */
  readonly fits: (other: Profile) => Promise<boolean>
  /** Whether its packages are the ones it read, or a window is there to tell it of new ones. */
  readonly current: () => Promise<boolean>
  /** Taken out of use: what is on it finishes, what lasts is sent to the next, and it ends. */
  readonly retire: () => void
  /**
   * An API session's socket path for `socket`, which holds the server for as long as it is open. A
   * `lasting` one (VS Code's ESLint) is ended when the server is retired, and asks again.
   */
  readonly session: (socket: Socket, lasting: boolean) => Promise<string>
  /** The language client on `socket` served, `own` being its profile; what takes its messages. */
  readonly client: (socket: Socket, own: Profile) => (message: Message) => void
  readonly stop: () => void
}

/** The ids of the requests this process makes of a window itself, whose answers go no further. */
const OWN = "shared-tsrs:"

/** How long after a window joins its own watching has surely begun. */
const SETTLED_MS = 5000

/** How often, at most, the disk is looked over for clients that do not watch it: a tenth of the time. */
const LOOK_MS = 2000

const DIAGNOSTICS: ReadonlyArray<string> = Object.freeze([
  "textDocument/diagnostic",
  "workspace/diagnostic",
])

/** Whether `value` is a registration: what tsrs registers, or unregisters, by its id. */
const isRegistration = (value: unknown): value is Registration =>
  typeof field(value, "id") === "string"

/** The registrations in `value`, a list of them; none where it is not one. */
const registrationsIn = (value: unknown): ReadonlyArray<Registration> =>
  Array.isArray(value) ? value.filter(isRegistration) : []

/**
 * tsrs' allocator (mimalloc) gives back what it frees at once. At its default delay it kept what a
 * busy moment had used, and the shared tsrs lives as long as the editor: after three API sessions
 * type-checked every project of a workspace at once, it kept 1,251 MB against 297 MB at 0, in the
 * same time (tsrs 7.1.0, 2027-01-01; MIMALLOC_ARENA_PURGE_MULT alone changed nothing).
 */
const ALLOCATOR = Object.freeze({ MIMALLOC_PURGE_DELAY: "0" })

/** `tsrs` started for the workspace at `root` as `profile` has it; `ended` is called once it is gone. */
export const instance = (
  tsrs: string,
  root: string,
  profile: Profile,
  ended: () => void,
): Instance => {
  // eslint-disable-next-line n/require-child-process-timeout -- tsrs runs for as long as the instance: retire and stop end it
  const child = spawn(tsrs, ["--lsp", "--stdio"], {
    cwd: root,
    env: { ...process.env, ...ALLOCATOR },
    stdio: ["pipe", "pipe", "inherit"],
  })
  const disk = files(root)
  /** What waits for tsrs' answers, by the id each was asked with. */
  const waiting = MutableRef.make<ReadonlyMap<number, (message: Message) => void>>(new Map())
  const clients = MutableRef.make<ReadonlyArray<Client>>([])
  const sessions = MutableRef.make<ReadonlyMap<Socket, boolean>>(new Map())
  const registered = MutableRef.make<ReadonlyMap<string, Registration>>(new Map())
  /** What ends each client's connection, once tsrs has. */
  const gone = MutableRef.make<ReadonlySet<() => void>>(new Set())
  const asked = MutableRef.make(0)
  const retired = MutableRef.make(false)
  const looked = MutableRef.make(0)
  const took = MutableRef.make(0)

  const send = (message: Message): void => {
    if (child.stdin.writable) child.stdin.write(framed(message))
  }
  const ask = async (method: string, params: unknown): Promise<Message> =>
    new Promise((resolve) => {
      const id = MutableRef.get(asked) + 1
      MutableRef.set(asked, id)
      MutableRef.set(waiting, withEntry(MutableRef.get(waiting), id, resolve))
      send({ id, method, params })
    })
  const open = documents((method, params) => {
    send({ method, params })
  })
  const windows = (): ReadonlyArray<Client> =>
    MutableRef.get(clients).filter(({ window }) => window)

  /** Ends the server once it is retired and nothing is on it. */
  const settle = (): void => {
    if (
      MutableRef.get(retired) &&
      MutableRef.get(clients).length === 0 &&
      MutableRef.get(sessions).size === 0
    ) {
      child.kill()
    }
  }

  /** tsrs told of what changed on disk since it was last looked at. */
  const look = async (): Promise<void> => {
    const at = Date.now()
    MutableRef.set(looked, at)
    const changes = await disk.changes()
    MutableRef.set(took, Date.now() - at)
    if (changes.length > 0) send({ method: "workspace/didChangeWatchedFiles", params: { changes } })
  }

  /** A request of tsrs' own: a window's to answer, else answered as by one with nothing set. */
  const requested = (message: Message): void => {
    const { params } = message
    const removed = registrationsIn(field(params, "unregisterations"))
    const added = new Map([
      ...MutableRef.get(registered),
      ...registrationsIn(field(params, "registrations")).map((one) => [one.id, one] as const),
    ])
    MutableRef.set(
      registered,
      new Map([...added].filter(([id]) => removed.every((one) => one.id !== id))),
    )
    const [first, ...others] = windows()
    if (first === undefined) {
      const items = field(params, "items")
      send({ id: message.id ?? 0, result: Array.isArray(items) ? items.map(() => null) : null })
      return
    }
    first.send(message)
    if (message.method === "workspace/configuration") return
    others.forEach((other) => {
      other.send({ ...message, id: `${OWN}${String(message.id)}` })
    })
  }

  child.stdout.on(
    "data",
    reader((message) => {
      if (message.method === undefined) {
        const id = Number(message.id)
        const answered = MutableRef.get(waiting).get(id)
        MutableRef.set(waiting, withoutEntry(MutableRef.get(waiting), id))
        answered?.(message)
      } else if (message.id === undefined) {
        MutableRef.get(clients).forEach((client) => {
          client.send(message)
        })
      } else {
        requested(message)
      }
    }),
  )
  child.stdin.on("error", () => undefined)
  child.on("error", (error) => {
    process.stderr.write(`tsrs did not start: ${error.message}\n`)
    ended()
  })
  child.on("exit", () => {
    MutableRef.get(waiting).forEach((answered) => {
      answered({ error: { message: "tsrs has ended" } })
    })
    MutableRef.get(gone).forEach((drop) => {
      drop()
    })
    MutableRef.get(sessions).forEach((_lasting, socket) => {
      socket.destroy()
    })
    ended()
  })

  const initialized = (async (): Promise<Message> => {
    // * Listed while it starts, before it reads anything, so nothing changes between the two unseen.
    const listed = disk.note()
    const name = root.split("/").at(-1) ?? root
    const rootUri = pathToFileURL(root).href
    const answer = await ask("initialize", {
      ...profile,
      // * tsrs ends with the process named here.
      processId: process.pid,
      rootUri,
      workspaceFolders: [{ uri: rootUri, name }],
    })
    await listed
    send({ method: "initialized", params: {} })
    return answer
  })()

  return {
    fits: async (other) =>
      !MutableRef.get(retired) && same(profile, other) && !(await disk.reinstalled()),

    current: async () => windows().length > 0 || !(await disk.reinstalled()),

    retire: () => {
      MutableRef.set(retired, true)
      MutableRef.get(sessions).forEach((lasting, socket) => {
        if (lasting) socket.destroy()
      })
      settle()
    },

    session: async (socket, lasting) => {
      MutableRef.set(sessions, withEntry(MutableRef.get(sessions), socket, lasting))
      socket.once("close", () => {
        MutableRef.set(sessions, withoutEntry(MutableRef.get(sessions), socket))
        settle()
      })
      await initialized
      const { result, error } = await ask("custom/initializeAPISession", {})
      const pipe = field(result, "pipe")
      if (typeof pipe !== "string") throw new TypeError(`no session: ${JSON.stringify(error)}`)
      return pipe
    },

    client: (socket, own) => {
      const client: Client = {
        window: watches(own),
        send: (message) => {
          if (socket.writable) socket.write(framed(message))
        },
      }
      /** The id each of the client's requests was passed on to tsrs with, while it is open. */
      const ids = MutableRef.make<ReadonlyMap<number | string, number>>(new Map())
      const settling = MutableRef.make<NodeJS.Timeout | undefined>(undefined)
      const drop = (): void => {
        socket.destroy()
      }
      MutableRef.set(gone, new Set([...MutableRef.get(gone), drop]))
      MutableRef.set(clients, [...MutableRef.get(clients), client])
      socket.once("close", () => {
        clearTimeout(MutableRef.get(settling))
        MutableRef.set(gone, new Set([...MutableRef.get(gone)].filter((one) => one !== drop)))
        MutableRef.set(
          clients,
          MutableRef.get(clients).filter((one) => one !== client),
        )
        open.left(client)
        // * What changes from here on is nobody's to tell: compared with this at the next look.
        if (client.window && windows().length === 0) void disk.note()
        settle()
      })

      const request = async (
        id: number | string,
        method: string,
        params: unknown,
      ): Promise<void> => {
        if (method === "initialize") {
          const answer = await initialized
          await look()
          client.send({ ...answer, id })
          return
        }
        // * The server outlives a client: each is told it is shut down, none shuts it down.
        if (method === "shutdown") {
          client.send({ id, result: null })
          return
        }
        if (
          DIAGNOSTICS.includes(method) &&
          windows().length === 0 &&
          Date.now() - MutableRef.get(looked) > Math.max(LOOK_MS, MutableRef.get(took) * 10)
        ) {
          await look()
        }
        const answered = ask(method, params)
        MutableRef.set(ids, withEntry(MutableRef.get(ids), id, MutableRef.get(asked)))
        client.send({ ...(await answered), id })
        MutableRef.set(ids, withoutEntry(MutableRef.get(ids), id))
      }

      /** What tsrs has registered passed on to a window, whose answer is not waited for. */
      const joined = (): void => {
        if (!client.window) return
        const registrations = [...MutableRef.get(registered).values()]
        if (registrations.length > 0) {
          client.send({
            id: `${OWN}join`,
            method: "client/registerCapability",
            params: { registrations },
          })
        }
        MutableRef.set(
          settling,
          setTimeout(() => void look(), SETTLED_MS),
        )
      }

      return (message) => {
        const { id, method, params } = message
        if (method === undefined) {
          if (!String(id).startsWith(OWN)) send(message)
        } else if (id !== undefined) {
          void request(id, method, params)
        } else if (method === "exit") {
          socket.end()
        } else if (method === "$/cancelRequest") {
          const cancelled = field(params, "id")
          const mine =
            typeof cancelled === "string" || typeof cancelled === "number"
              ? MutableRef.get(ids).get(cancelled)
              : undefined
          if (mine !== undefined) send({ method, params: { id: mine } })
        } else if (method === "initialized") {
          joined()
        } else if (!open.heard(client, method, params)) {
          send(message)
        }
      }
    },

    stop: () => {
      child.kill()
    },
  }
}
