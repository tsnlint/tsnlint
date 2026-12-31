// One tsrs, running as a language server, and everything on it: the language clients that speak to
// it (VS Code, Claude Code's relay) and the API sessions it hands out (`tsc`, ESLint, tsnlint,
// react-runtime-lint). It is started as the last VS Code window would start it (profile.mts), so a
// window joins it as it runs: what it registered is passed on to the window, and what changed on disk
// with no window there is told it (files.mts).
import { spawn } from "node:child_process"
import type { Socket } from "node:net"
import { pathToFileURL } from "node:url"
import { same, watches, type Profile } from "./profile.mts"
import { documents } from "./documents.mts"
import { files } from "./files.mts"
import { framed, reader, type Message } from "./messages.mts"

/** A language client, a `window` being one that reports the files that change on disk. */
interface Client {
  readonly send: (message: Message) => void
  readonly window: boolean
}

type Waiting = (message: Message) => void

/** What tsrs asks its client to report: kept, for the windows that join later. */
interface Registration {
  readonly id: string
}

export type Instance = ReturnType<typeof instance>

/** The ids of the requests this process makes of a window itself, whose answers go no further. */
const OWN = "shared-tsrs:"

/** How long after a window joins its own watching has surely begun. */
const SETTLED_MS = 5000

/** How often, at most, the disk is looked over for clients that do not watch it: a tenth of the time. */
const LOOK_MS = 2000

const DIAGNOSTICS = new Set(["textDocument/diagnostic", "workspace/diagnostic"])

/** `tsrs` started for the workspace at `root` as `profile` has it; `ended` is called once it is gone. */
export const instance = (tsrs: string, root: string, profile: Profile, ended: () => void) => {
  const child = spawn(tsrs, ["--lsp", "--stdio"], { cwd: root, stdio: ["pipe", "pipe", "inherit"] })
  const disk = files(root)
  const waiting = new Map<number, Waiting>()
  const clients: Array<Client> = []
  const sessions = new Map<Socket, boolean>()
  const registered = new Map<string, Registration>()
  let asked = 0
  let retired = false
  let looked = 0
  let took = 0

  const send = (message: Message): void => {
    if (child.stdin.writable) child.stdin.write(framed(message))
  }
  const ask = async (method: string, params: unknown): Promise<Message> =>
    new Promise((resolve) => {
      asked += 1
      waiting.set(asked, resolve)
      send({ id: asked, method, params })
    })
  const open = documents((method, params) => {
    send({ method, params })
  })
  const windows = (): ReadonlyArray<Client> => clients.filter(({ window }) => window)

  /** Ends the server once it is retired and nothing is on it. */
  const settle = (): void => {
    if (retired && clients.length === 0 && sessions.size === 0) child.kill()
  }

  /** tsrs told of what changed on disk since it was last looked at. */
  const look = async (): Promise<void> => {
    looked = Date.now()
    const changes = await disk.changes()
    took = Date.now() - looked
    if (changes.length > 0) send({ method: "workspace/didChangeWatchedFiles", params: { changes } })
  }

  /** A request of tsrs' own: a window's to answer, else answered as by one with nothing set. */
  const requested = (message: Message): void => {
    const params = (message.params ?? {}) as {
      readonly items?: ReadonlyArray<unknown>
      readonly registrations?: ReadonlyArray<Registration>
      readonly unregisterations?: ReadonlyArray<Registration>
    }
    for (const one of params.registrations ?? []) registered.set(one.id, one)
    for (const one of params.unregisterations ?? []) registered.delete(one.id)
    const [first, ...others] = windows()
    if (first === undefined) {
      send({ id: message.id ?? 0, result: params.items?.map(() => null) ?? null })
      return
    }
    first.send(message)
    if (message.method === "workspace/configuration") return
    for (const other of others) {
      other.send({ ...message, id: `${OWN}${String(message.id)}` })
    }
  }

  child.stdout.on(
    "data",
    reader((message) => {
      if (message.method === undefined) {
        const answered = waiting.get(Number(message.id))
        waiting.delete(Number(message.id))
        answered?.(message)
      } else if (message.id === undefined) {
        for (const client of clients) client.send(message)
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
  const gone = new Set<() => void>()
  child.on("exit", () => {
    for (const answered of waiting.values()) answered({ error: { message: "tsrs has ended" } })
    for (const drop of gone) drop()
    for (const socket of sessions.keys()) socket.destroy()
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
    /** Whether a window like `other` can join it: started with the same, and its packages the same. */
    fits: async (other: Profile): Promise<boolean> =>
      !retired && same(profile, other) && !(await disk.reinstalled()),

    /** Whether its packages are the ones it read, or a window is there to tell it of new ones. */
    current: async (): Promise<boolean> => windows().length > 0 || !(await disk.reinstalled()),

    /** Taken out of use: what is on it finishes, what lasts is sent to the next, and it ends. */
    retire: (): void => {
      retired = true
      for (const [socket, lasting] of sessions) if (lasting) socket.destroy()
      settle()
    },

    /**
     * An API session's socket path for `socket`, which holds the server for as long as it is open. A
     * `lasting` one (VS Code's ESLint) is ended when the server is retired, and asks again.
     */
    session: async (socket: Socket, lasting: boolean): Promise<string> => {
      sessions.set(socket, lasting)
      socket.once("close", () => {
        sessions.delete(socket)
        settle()
      })
      await initialized
      const { result, error } = await ask("custom/initializeAPISession", {})
      const pipe = (result as { readonly pipe?: unknown } | undefined)?.pipe
      if (typeof pipe !== "string") throw new Error(`no session: ${JSON.stringify(error)}`)
      return pipe
    },

    /** The language client on `socket` served, `own` being its profile; what takes its messages. */
    client: (socket: Socket, own: Profile): ((message: Message) => void) => {
      const client: Client = {
        window: watches(own),
        send: (message) => {
          if (socket.writable) socket.write(framed(message))
        },
      }
      const ids = new Map<number | string, number>()
      const drop = (): void => {
        socket.destroy()
      }
      let settling: NodeJS.Timeout | undefined
      gone.add(drop)
      clients.push(client)
      socket.once("close", () => {
        clearTimeout(settling)
        gone.delete(drop)
        clients.splice(clients.indexOf(client), 1)
        open.left(client)
        // * What changes from here on is nobody's to tell: compared with this at the next look.
        if (client.window && windows().length === 0) void disk.note()
        settle()
      })

      const request = async (id: number | string, method: string, params: unknown) => {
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
          DIAGNOSTICS.has(method) &&
          windows().length === 0 &&
          Date.now() - looked > Math.max(LOOK_MS, took * 10)
        ) {
          await look()
        }
        const answered = ask(method, params)
        ids.set(id, asked)
        client.send({ ...(await answered), id })
        ids.delete(id)
      }

      /** What tsrs has registered passed on to a window, whose answer is not waited for. */
      const joined = (): void => {
        if (!client.window) return
        if (registered.size > 0) {
          client.send({
            id: `${OWN}join`,
            method: "client/registerCapability",
            params: { registrations: [...registered.values()] },
          })
        }
        settling = setTimeout(() => void look(), SETTLED_MS)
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
          const own = ids.get((params as { readonly id: number | string }).id)
          if (own !== undefined) send({ method, params: { id: own } })
        } else if (method === "initialized") {
          joined()
        } else if (!open.heard(client, method, params)) {
          send(message)
        }
      }
    },

    stop: (): void => {
      child.kill()
    },
  }
}
