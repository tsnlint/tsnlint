// What changed on disk while no editor watched it. tsrs reads a file again only once told that it
// changed (tested: a made-up change, a thousand of them, a change of a folder or of
// tsconfig.json leave it as it was), which a VS Code window does. Without one, the workspace's files
// are listed and compared with the list before.
import type { Dirent, Stats } from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import { pathToFileURL } from "node:url"
import * as MutableRef from "effect/MutableRef"

/** A change as the language server protocol tells it: 1 created, 2 changed, 3 deleted. */
export interface FileChange {
  readonly uri: string
  readonly type: 1 | 2 | 3
}

/** What differs in a file once it is written, replaced or moved, and when it last changed. */
interface Stamp {
  readonly stamp: string
  readonly at: number
}

/** Each file by its path. */
type Listing = ReadonlyMap<string, Stamp>

/** A listing, and when it was begun. */
interface Look {
  readonly listing: Listing
  readonly at: number
}

/** The files of a workspace, as they were when last looked at. */
export interface Files {
  /** The list to compare with next, taken now. */
  readonly note: () => Promise<void>
  /** Whether packages were installed since: more has changed than is worth telling. */
  readonly reinstalled: () => Promise<boolean>
  /** What changed since the list before, which this one replaces. */
  readonly changes: () => Promise<ReadonlyArray<FileChange>>
}

const READ = /\.(?:[cm]?[jt]sx?|json)$/u
/** Folders passed over: packages (`reinstalled`), git's own and Turborepo's cache. */
const PASSED: ReadonlyArray<string> = Object.freeze(["node_modules", ".git", ".turbo"])

/** A file changed this shortly before a listing may have changed since tsrs read it. */
const RECENT_MS = 10_000

/** `folder`'s entries; none where it cannot be read. */
const entriesOf = async (folder: string): Promise<ReadonlyArray<Dirent>> => {
  try {
    return await fs.readdir(folder, { withFileTypes: true })
  } catch {
    return []
  }
}

/** `file`'s status; undefined where it is gone. */
const statOf = async (file: string): Promise<Stats | undefined> => {
  try {
    return await fs.stat(file)
  } catch {
    return undefined
  }
}

/** The files under `folder` of the workspace at `root` that READ takes, each with its stamp. */
const walk = async (
  root: string,
  folder: string,
): Promise<ReadonlyArray<readonly [string, Stamp]>> => {
  const entries = await entriesOf(folder)
  // * Another checkout inside this one (a worktree, a clone) is a workspace of its own.
  if (folder !== root && entries.some(({ name }) => name === ".git")) return []
  const found = await Promise.all(
    entries.map(async (entry): Promise<ReadonlyArray<readonly [string, Stamp]>> => {
      const file = path.join(folder, entry.name)
      if (entry.isDirectory()) return PASSED.includes(entry.name) ? [] : walk(root, file)
      if (!READ.test(entry.name)) return []
      const stat = await statOf(file)
      // * ctime: a file moved here or given its old mtime back has a new one all the same.
      return stat === undefined
        ? []
        : [
            [
              file,
              {
                stamp: `${String(stat.ino)} ${String(stat.ctimeMs)} ${String(stat.size)}`,
                at: stat.ctimeMs,
              },
            ],
          ]
    }),
  )
  return found.flat()
}

const list = async (root: string): Promise<Listing> => new Map(await walk(root, root))

/** When the packages of the workspace at `root` were last installed. */
const installed = async (root: string): Promise<number> => {
  const stat = await statOf(path.join(root, "node_modules/.modules.yaml"))
  return stat?.ctimeMs ?? 0
}

const uri = (file: string): string => pathToFileURL(file).href

/** The files of the workspace at `root`, as they were when last looked at. */
export const files = (root: string): Files => {
  const before = MutableRef.make<Promise<Look> | undefined>(undefined)
  const install = installed(root)
  const look = async (): Promise<Look> => {
    const at = Date.now()
    return { listing: await list(root), at }
  }
  return {
    note: async () => {
      const taken = look()
      MutableRef.set(before, taken)
      await taken
    },
    reinstalled: async () => (await install) !== (await installed(root)),
    changes: async () => {
      const last = await MutableRef.get(before)
      const taken = look()
      MutableRef.set(before, taken)
      const { listing } = await taken
      if (last === undefined) return []
      return [
        ...[...listing].flatMap(([file, { stamp, at }]): ReadonlyArray<FileChange> => {
          const known = last.listing.get(file)
          if (known === undefined) return [{ uri: uri(file), type: 1 }]
          const changed = known.stamp !== stamp || at > last.at - RECENT_MS
          return changed ? [{ uri: uri(file), type: 2 }] : []
        }),
        ...[...last.listing.keys()]
          .filter((file) => !listing.has(file))
          .map((file): FileChange => ({ uri: uri(file), type: 3 })),
      ]
    },
  }
}
