// Where a workspace's TypeScript 7 is: the files install/ wrote in its node_modules/.typescript7, and
// the socket its server answers on.
import { createHash } from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"

/** The programs in the `node_modules/.typescript7` nearest above `folder`. */
export interface Programs {
  /** What every tool starts as TypeScript 7: it connects to the workspace's one tsrs. */
  readonly tsc: string
  /** tsrs itself, for a test that needs, and stops, a server of its own. */
  readonly tsrs: string
}

export const programs = (folder: string): Programs => {
  const home = path.join(folder, "node_modules", ".typescript7")
  const tsc = path.join(home, "tsc")
  if (fs.existsSync(tsc)) return { tsc, tsrs: path.join(home, "tsrs") }
  const parent = path.dirname(folder)
  if (parent === folder) throw new Error("no node_modules/.typescript7/tsc: run pnpm install")
  return programs(parent)
}

/** The tsrs that `home`, a workspace's node_modules/.typescript7, names (install/link.mts writes it). */
export const programIn = (home: string): string => fs.readlinkSync(path.join(home, "tsrs"))

/** What names a workspace's instance: its folder and its tsrs, so an upgrade starts another. */
const nameOf = (home: string): string =>
  createHash("sha256")
    .update(`${fs.realpathSync(home)}\0${programIn(home)}\0${import.meta.filename}`)
    .digest("hex")
    .slice(0, 16)

/** The socket the instance answers on: in the user's own folder, as a socket's path is short. */
export const socketOf = (home: string): string =>
  path.join(os.tmpdir(), `tsrs-${String(process.getuid?.())}`, `${nameOf(home)}.sock`)
