// Which TypeScript 7 tsnlint starts, where it starts one: the command line's API session
// (cli.ts), and the language server's own server when its client hands it none (lsp.ts).
import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"

/**
 * The project's own TypeScript 7 build where it links one, `node_modules/.typescript7/tsc`, the
 * nearest above `folder` (a project patching TypeScript 7, as Effect's build does, links it there for
 * its editor and type checks alike); none where it links none, and the API starts the one
 * @typescript/native bundles. TSNLINT_TSC, set, names the executable instead (`chosen`).
 */
export const typescript7 = (folder: string): string | undefined => {
  const link = path.join(folder, "node_modules", ".typescript7", "tsc")
  if (fs.existsSync(link)) return link
  const parent = path.dirname(folder)
  return parent === folder ? undefined : typescript7(parent)
}

/** The executable tsnlint starts for `folder`: TSNLINT_TSC's, else the project's own; none for the bundled one. */
export const chosen = (folder: string): string | undefined => {
  const given = process.env.TSNLINT_TSC
  return given !== undefined && given !== "" ? given : typescript7(folder)
}

/** The command starting TypeScript 7 as a language server for `folder`. */
export const serverCommand = (folder: string): readonly [string, ReadonlyArray<string>] => {
  const own = chosen(folder)
  if (own !== undefined) return [own, ["--lsp", "--stdio"]]
  const manifest = createRequire(import.meta.url).resolve("@typescript/native/package.json")
  return [process.execPath, [path.join(path.dirname(manifest), "lib/tsc.js"), "--lsp", "--stdio"]]
}
