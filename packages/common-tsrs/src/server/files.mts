// What changed on disk while no editor watched it. tsrs reads a file again only once told that it
// changed (tested: a made-up change, a thousand of them, a change of a folder or of
// tsconfig.json leave it as it was), which a VS Code window does. Without one, the workspace's files
// are listed and compared with the list before.
import type { Dirent } from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import { pathToFileURL } from "node:url"

/** A change as the language server protocol tells it: 1 created, 2 changed, 3 deleted. */
export interface FileChange {
  readonly uri: string
  readonly type: 1 | 2 | 3
}

/** Each file by its path, with what differs once it is written, replaced or moved. */
type Listing = ReadonlyMap<string, { readonly stamp: string; readonly at: number }>

const READ = /\.(?:[cm]?[jt]sx?|json)$/u
/** Folders passed over: packages (`reinstalled`), git's own and Turborepo's cache. */
const PASSED = new Set(["node_modules", ".git", ".turbo"])

/** A file changed this shortly before a listing may have changed since tsrs read it. */
const RECENT_MS = 10_000

const list = async (root: string): Promise<Listing> => {
  const files = new Map<string, { stamp: string; at: number }>()
  const walk = async (folder: string): Promise<void> => {
    const entries: ReadonlyArray<Dirent> = await fs
      .readdir(folder, { withFileTypes: true })
      .catch(() => [])
    // * Another checkout inside this one (a worktree, a clone) is a workspace of its own.
    if (folder !== root && entries.some(({ name }) => name === ".git")) return
    await Promise.all(
      entries.map(async (entry) => {
        const file = path.join(folder, entry.name)
        if (entry.isDirectory()) {
          if (!PASSED.has(entry.name)) await walk(file)
        } else if (READ.test(entry.name)) {
          const stat = await fs.stat(file).catch(() => undefined)
          if (stat === undefined) return
          // * ctime: a file moved here or given its old mtime back has a new one all the same.
          files.set(file, {
            stamp: `${String(stat.ino)} ${String(stat.ctimeMs)} ${String(stat.size)}`,
            at: stat.ctimeMs,
          })
        }
      }),
    )
  }
  await walk(root)
  return files
}

/** When the packages of the workspace at `root` were last installed. */
const installed = async (root: string): Promise<number> => {
  const stat = await fs.stat(path.join(root, "node_modules/.modules.yaml")).catch(() => undefined)
  return stat?.ctimeMs ?? 0
}

/** The files of the workspace at `root`, as they were when last looked at. */
export const files = (root: string) => {
  let before: Promise<{ readonly listing: Listing; readonly at: number }> | undefined
  const install = installed(root)
  const look = async (): Promise<{ readonly listing: Listing; readonly at: number }> => {
    const at = Date.now()
    return { listing: await list(root), at }
  }
  return {
    /** The list to compare with next, taken now. */
    note: async (): Promise<void> => {
      before = look()
      await before
    },
    /** Whether packages were installed since: more has changed than is worth telling. */
    reinstalled: async (): Promise<boolean> => (await install) !== (await installed(root)),
    /** What changed since the list before, which this one replaces. */
    changes: async (): Promise<ReadonlyArray<FileChange>> => {
      const last = await before
      before = look()
      const { listing } = await before
      if (last === undefined) return []
      const uri = (file: string): string => pathToFileURL(file).href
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
