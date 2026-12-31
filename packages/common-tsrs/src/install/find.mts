// Where the workspace's TypeScript 7 is: tsrs, the Rust port (oxc-project/tsrs), in @effect/tsgo's
// build of it, which reports the Effect language service's diagnostics too. Nothing runs TypeScript 7
// in Go.
// The package keeps that name: it is where Effect ships its tsrs. TypeScript 6 stays the workspace's
// `typescript` for what needs its JavaScript API (typescript-eslint's parser).
//
// Both it and `@typescript/native`, TypeScript 7's own package, are this package's dependencies.
import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"

const require = createRequire(import.meta.url)

/** The folder of @effect/tsgo's platform package, an optional dependency of it, one per machine. */
const platformFolder = (): string => {
  const fromEffectTsgo = createRequire(require.resolve("@effect/tsgo/package.json"))
  return path.dirname(
    fromEffectTsgo.resolve(`@effect/tsgo-${process.platform}-${process.arch}/package.json`),
  )
}

/** `name` as an executable of this platform. */
const program = (name: string): string => (process.platform === "win32" ? `${name}.exe` : name)

/** What @effect/tsgo's platform package says it carries: the version of tsrs it calls `latest`. */
interface Upstream {
  readonly tags?: { readonly tsrs?: { readonly latest?: string } }
}

/**
 * tsrs, the Rust port of TypeScript 7 (oxc-project/tsrs), in @effect/tsgo's build of it: the
 * version @effect/tsgo calls `latest`, named nowhere here, so it follows each upgrade. Undefined
 * where @effect/tsgo carries none.
 */
const tsrs = (folder: string): string | undefined => {
  const text = fs.readFileSync(path.join(folder, "lib", "upstream.json"), "utf8")
  const version = (JSON.parse(text) as Upstream).tags?.tsrs?.latest
  return version === undefined
    ? undefined
    : path.join(folder, "artifacts", "tsrs", version, program("tsrs"))
}

/** The tsrs everything runs; an error where @effect/tsgo is not installed or carries none. */
export const executable = (): string => {
  const file = tsrs(platformFolder())
  if (file !== undefined && fs.existsSync(file)) return file
  throw new Error(
    "@effect/tsgo carries no tsrs for this machine: TypeScript 7 has nothing to run on",
  )
}

/**
 * `@typescript/native`'s folder. An error where its platform package, which holds the compiler its
 * API and its `tsc` start (lib/tsc, TypeScript's getExePath), is not this package.
 */
export const native = (): string => {
  const manifest = fs.realpathSync(require.resolve("@typescript/native/package.json"))
  const platform = `@typescript/typescript-${process.platform}-${process.arch}`
  const found = createRequire(manifest).resolve(`${platform}/package.json`)
  const { name } = JSON.parse(fs.readFileSync(found, "utf8")) as { readonly name: string }
  if (name !== platform) return path.dirname(manifest)
  throw new Error(
    `TypeScript 7 has its own compiler here: override ${platform} with this package in pnpm-workspace.yaml`,
  )
}
