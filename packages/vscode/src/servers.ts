// Which tsnlint judges a file: the one its own package has installed, as VS Code's ESLint extension
// runs the project's own ESLint, so the editor shows what the package's lint fails on. Looked up
// from the folder of the tsnlint.config.ts nearest above the file; a file with none above it is
// judged by none, and starts nothing.
import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"

const CONFIG_FILE = "tsnlint.config.ts"
const PACKAGE = "@tsnlint/core"

/** A workspace's tsnlint: its command, run with `--lsp`, and its version. */
export interface Tsnlint {
  readonly bin: string
  readonly version: string
}

/** The folder of the nearest tsnlint.config.ts at or above `folder`, none without one. */
export const configFolderAbove = (folder: string): string | undefined => {
  if (fs.existsSync(path.join(folder, CONFIG_FILE))) return folder
  const parent = path.dirname(folder)
  return parent === folder ? undefined : configFolderAbove(parent)
}

/** The field `name` of `value`, none when it is no object or has none. */
const field = (value: unknown, name: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, name) : undefined

/** The tsnlint installed for `configFolder`, none where none is. */
export const installedFor = (configFolder: string): Tsnlint | undefined => {
  try {
    const manifest = createRequire(path.join(configFolder, CONFIG_FILE)).resolve(
      `${PACKAGE}/package.json`,
    )
    const read: unknown = JSON.parse(fs.readFileSync(manifest, "utf8"))
    const bin = field(field(read, "bin"), "tsnlint")
    const version = field(read, "version")
    return typeof bin === "string" && typeof version === "string"
      ? { bin: path.join(path.dirname(manifest), bin), version }
      : undefined
  } catch {
    return undefined
  }
}
