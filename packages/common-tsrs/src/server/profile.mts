// What a language client says of itself as it connects, which tsrs takes once, as it starts: what the
// client can do and the extension's options. A VS Code window can join a running tsrs only where that
// one was started with the same, so the last window's are kept beside the launcher and every tsrs is
// started with them; where the extension has changed since, the window starts another.
import fs from "node:fs"
import path from "node:path"
import { isDeepStrictEqual } from "node:util"
import { field, stringOf } from "#/values"

/** The parts of `initialize`'s parameters tsrs acts on. */
export interface Profile {
  readonly capabilities: object
  readonly initializationOptions: unknown
  readonly locale: string
}

export const profileOf = (params: unknown): Profile => {
  const capabilities = field(params, "capabilities")
  return {
    capabilities: typeof capabilities === "object" && capabilities !== null ? capabilities : {},
    initializationOptions: field(params, "initializationOptions") ?? null,
    locale: stringOf(field(params, "locale")) ?? "en",
  }
}

/** Whether a client reports the files that change on disk, as VS Code does and Claude Code does not. */
export const watches = ({ capabilities }: Profile): boolean =>
  field(field(field(capabilities, "workspace"), "didChangeWatchedFiles"), "dynamicRegistration") ===
  true

export const same = (one: Profile, other: Profile): boolean => isDeepStrictEqual(one, other)

const fileIn = (home: string): string => path.join(home, "window.json")

/** The last window's, undefined before the first. */
export const lastWindow = (home: string): Profile | undefined => {
  try {
    return profileOf(JSON.parse(fs.readFileSync(fileIn(home), "utf8")))
  } catch {
    return undefined
  }
}

export const keepWindow = (home: string, profile: Profile): void => {
  // * Moved into place, so it is never read half written.
  const written = `${fileIn(home)}.${String(process.pid)}`
  fs.writeFileSync(written, JSON.stringify(profile))
  fs.renameSync(written, fileIn(home))
}
