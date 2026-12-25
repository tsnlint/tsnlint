// The rule sets that judge a file: those the nearest tsnlint.config.ts at or above its folder names
// in its default export, a list of rule sets (ruleSet.ts), as ESLint takes a file's nearest
// eslint.config.ts; none without one. Any folder can have one, a package's at its root most often.
// The host loads it wherever it runs: the command line (src/cli.ts), the editor's extension
// host (tsgo-link) and Claude Code's relay.
//
// The file is TypeScript, which may import the workspace's own packages by name, resolving to
// their sources only under an export condition of the workspace's (a package's `exports` naming,
// say, `"my-source": "./src/index.ts"`), which no host process starts with. The workspace names
// those conditions in its root package.json, `"tsnlint": { "conditions": ["my-source"] }`, and
// every resolution from inside the workspace gets them, by a resolve hook registered once a process
// (`registerHooks`, synchronous and in the thread: `register`'s is deprecated on Node 26); one from
// outside it (another VS Code extension's) resolves as before. A workspace naming none gets no
// hook. It works on Node 24.22, VS Code's, and later.
import fs from "node:fs"
// eslint-disable-next-line n/no-unsupported-features/node-builtins -- experimental on Node 24 and 26, the one in-thread resolve hook: register() is deprecated on 26
import { registerHooks } from "node:module"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { MutableHashMap, MutableRef, Option } from "effect"
import { FIELD } from "./off.ts"
import { isRuleSet, type RuleSet } from "./ruleSet.ts"

/** The file naming the rule sets that judge the files at and below its folder. */
export const CONFIG_FILE = "tsnlint.config.ts"

/** The folder of the nearest tsnlint.config.ts at or above `fileName`'s, none without one. */
export const configFolderOf = (fileName: string): string | undefined => {
  const above = (folder: string): string | undefined => {
    if (fs.existsSync(path.join(folder, CONFIG_FILE))) return folder
    const parent = path.dirname(folder)
    return parent === folder ? undefined : above(parent)
  }
  return above(path.dirname(fileName))
}

/** `file`'s JSON, none when it is missing or unreadable. */
const jsonOf = (file: string): unknown => {
  try {
    const read: unknown = JSON.parse(fs.readFileSync(file, "utf8"))
    return read
  } catch {
    return undefined
  }
}

/** `value`'s field `name`, none when it is no object. */
const fieldOf = (value: unknown, name: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, name) : undefined

/**
 * The folder of the workspace holding `folder`: the nearest one above with pnpm-workspace.yaml or a
 * package.json naming `workspaces`, else the nearest with a package.json, else none.
 */
const workspaceOf = (folder: string): string | undefined => {
  const above = (at: string, nearest: string | undefined): string | undefined => {
    const manifest = path.join(at, "package.json")
    if (
      fs.existsSync(path.join(at, "pnpm-workspace.yaml")) ||
      fieldOf(jsonOf(manifest), "workspaces") !== undefined
    )
      return at
    const found = nearest ?? (fs.existsSync(manifest) ? at : undefined)
    const parent = path.dirname(at)
    return parent === at ? found : above(parent, found)
  }
  return above(folder, undefined)
}

/** The export conditions a workspace's package.json names: `"tsnlint": { "conditions": [...] }`. */
const conditionsOf = (workspace: string): ReadonlyArray<string> => {
  const named = fieldOf(fieldOf(jsonOf(path.join(workspace, "package.json")), FIELD), "conditions")
  return Array.isArray(named)
    ? named.filter((one: unknown): one is string => typeof one === "string")
    : []
}

/** The conditions the hook adds, by the URL of the workspace they are added in: one hook a process. */
const hooked = MutableRef.make<ReadonlyMap<string, ReadonlyArray<string>>>(new Map())

/** The workspace's conditions added to every resolution from inside the workspace holding `folder`. */
const hookFor = (folder: string): void => {
  const workspace = workspaceOf(folder)
  if (workspace === undefined) return
  const root = pathToFileURL(`${workspace}${path.sep}`).href
  const before = MutableRef.get(hooked)
  if (before.has(root)) return
  const conditions = conditionsOf(workspace)
  MutableRef.set(hooked, new Map([...before, [root, conditions]]))
  if ([...before.values()].some((one) => one.length > 0) || conditions.length === 0) return
  registerHooks({
    resolve: (specifier, context, next) => {
      const added = [...MutableRef.get(hooked)]
        .filter(([one]) => context.parentURL?.startsWith(one) === true)
        .flatMap(([, named]) => named)
        .filter((one) => !context.conditions.includes(one))
      return next(
        specifier,
        added.length === 0
          ? context
          : { ...context, conditions: [...context.conditions, ...added] },
      )
    },
  })
}

/** A package's rule sets as last loaded, with the time its file had then. */
const loaded = MutableHashMap.empty<
  string,
  { readonly changed: number; readonly sets: ReadonlyArray<RuleSet> }
>()

/**
 * The rule sets of the package at `folder`: its tsnlint.config.ts's default export, read again
 * once the file changed; none without the file. A default export that is not a list of rule sets
 * is an error, naming the file.
 */
export const ruleSetsOf = async (folder: string): Promise<ReadonlyArray<RuleSet>> => {
  const file = path.join(folder, CONFIG_FILE)
  if (!fs.existsSync(file)) return []
  const changed = fs.statSync(file).mtimeMs
  const kept = Option.getOrUndefined(MutableHashMap.get(loaded, folder))
  if (kept?.changed === changed) return kept.sets
  hookFor(folder)
  // The file's time in its URL: a changed file is imported anew rather than read from the cache.
  const module: unknown = await import(`${pathToFileURL(file).href}?changed=${String(changed)}`)
  const sets: unknown =
    typeof module === "object" && module !== null ? Reflect.get(module, "default") : undefined
  if (!Array.isArray(sets) || !sets.every(isRuleSet))
    throw new TypeError(`${file}: its default export is not a list of rule sets`)
  MutableHashMap.set(loaded, folder, { changed, sets })
  return sets
}
