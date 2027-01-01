// `tsc` on the workspace's one tsrs (reach.mts): a build (`-b`) or one project (`-p`) checked and
// written by it over an API session, its findings printed as `tsc` prints them. These are the only
// ways the repositories call `tsc`; anything else is refused by name, never run some other way.
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { session } from "./reach.mts"

/** A finding, as TypeScript 7's API gives it. */
interface Diagnostic {
  readonly category: number
}

interface Program {
  readonly getConfigFileParsingDiagnostics: () => Promise<ReadonlyArray<Diagnostic>>
  readonly getSyntacticDiagnostics: () => Promise<ReadonlyArray<Diagnostic>>
  readonly getGlobalDiagnostics: () => Promise<ReadonlyArray<Diagnostic>>
  readonly getSemanticDiagnostics: () => Promise<ReadonlyArray<Diagnostic>>
  readonly emit: () => Promise<{
    readonly emitSkipped: boolean
    readonly diagnostics: ReadonlyArray<Diagnostic>
  }>
}

interface Built {
  readonly status: number
  readonly diagnostics?: ReadonlyArray<Diagnostic>
}

/** TypeScript 7's API, as much of it as `tsc` asks of. */
interface Api {
  readonly createBuildOrchestrator: (
    roots: ReadonlyArray<string>,
    options: object,
  ) => Promise<{ readonly build: () => Promise<Built> }>
  readonly createSnapshot: (params: object) => Promise<{
    readonly getConfiguredProject: (file: string) => { readonly program: Program } | undefined
  }>
  readonly close: () => Promise<void>
}

type Format = (diagnostics: ReadonlyArray<Diagnostic>, host: object) => string

/** TypeScript 7's API module and its diagnostics' formatter, as much of them as `tsc` asks of. */
interface Modules {
  readonly API: { readonly fromLSPConnection: (options: object) => Promise<Api> }
  readonly formatDiagnostics: Format
  readonly formatDiagnosticsWithColorAndContext: Format
}

/** The modules of TypeScript 7's package at `native` that `tsc` uses. */
const loaded = async (native: string): Promise<Modules> => {
  const load = async (file: string): Promise<unknown> =>
    import(pathToFileURL(path.join(native, "dist/api", file)).href)
  const [api, formatter] = await Promise.all([load("async/api.js"), load("diagnosticFormatter.js")])
  return {
    // oxlint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- TypeScript 7's API module, declared apart from this package: typed by the part tsc calls
    ...(api as Pick<Modules, "API">),
    // oxlint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- its formatter, likewise
    ...(formatter as Omit<Modules, "API">),
  }
}

/** What a `tsc` was asked for. */
export type Asked =
  | { readonly kind: "build"; readonly projects: ReadonlyArray<string>; readonly force: boolean }
  | { readonly kind: "project"; readonly project: string; readonly check: boolean }

/** A folder or a file as the tsconfig it names. */
const configOf = (name: string): string => {
  const file = path.resolve(name)
  return fs.statSync(file, { throwIfNoEntry: false })?.isDirectory() === true
    ? path.join(file, "tsconfig.json")
    : file
}

/** An error naming `arg`, which this `tsc` does not take. */
const refused = (arg: string): never => {
  throw new Error(
    `tsc ${arg}: not taken. This tsc runs on the workspace's one tsrs, as \`tsc -b [PROJECT...] [--force]\` or \`tsc -p PROJECT [--noCheck]\`.`,
  )
}

/** `args` as what they ask for; an error naming the first this `tsc` does not take. */
export const asked = (args: ReadonlyArray<string>): Asked => {
  const [first, ...rest] = args
  if (first === "-b" || first === "--build") {
    const projects = rest.filter((arg) => !arg.startsWith("-"))
    const other = rest.find((arg) => arg.startsWith("-") && arg !== "--force" && arg !== "-f")
    if (other !== undefined) refused(other)
    return {
      kind: "build",
      projects: (projects.length === 0 ? ["."] : projects).map(configOf),
      force: rest.some((arg) => arg === "--force" || arg === "-f"),
    }
  }
  const [project, ...options] = rest
  if (project === undefined || (first !== "-p" && first !== "--project")) {
    return refused(first ?? "without arguments")
  }
  const other = options.find((arg) => arg !== "--noCheck")
  if (other !== undefined) refused(other)
  return { kind: "project", project: configOf(project), check: options.length === 0 }
}

const ERROR = 1

/** One project's findings and its files written; the exit code `tsc` gives. */
const compiled = async (
  api: Api,
  project: string,
  check: boolean,
): Promise<readonly [ReadonlyArray<Diagnostic>, number]> => {
  const snapshot = await api.createSnapshot({ openProjects: [project], ensurePrograms: true })
  const opened = snapshot.getConfiguredProject(project)
  if (opened === undefined) throw new Error(`${project} could not be opened`)
  const { program } = opened
  const parsed = [
    ...(await program.getConfigFileParsingDiagnostics()),
    ...(await program.getSyntacticDiagnostics()),
  ]
  const checked =
    check && parsed.length === 0
      ? [
          ...parsed,
          ...(await program.getGlobalDiagnostics()),
          ...(await program.getSemanticDiagnostics()),
        ]
      : parsed
  const { emitSkipped, diagnostics } = await program.emit()
  const found = [...checked, ...diagnostics]
  if (found.every(({ category }) => category !== ERROR)) return [found, 0]
  return [found, emitSkipped ? 1 : 2]
}

/** `tsc` with `args` on the instance of `home`, `native` being TypeScript 7's own package. */
export const tsc = async (
  home: string,
  native: string,
  args: ReadonlyArray<string>,
): Promise<number> => {
  const wanted = asked(args)
  const { API, formatDiagnostics, formatDiagnosticsWithColorAndContext } = await loaded(native)
  const { pipe, close } = await session(home)
  try {
    const api = await API.fromLSPConnection({ pipe })
    const [found, code] =
      wanted.kind === "project"
        ? await compiled(api, wanted.project, wanted.check)
        : await (async () => {
            const orchestrator = await api.createBuildOrchestrator(wanted.projects, {
              cwd: process.cwd(),
              force: wanted.force,
            })
            const { status, diagnostics = [] } = await orchestrator.build()
            return [diagnostics, status] as const
          })()
    const host = {
      getCurrentDirectory: () => process.cwd(),
      getCanonicalFileName: (name: string) => name,
      getNewLine: () => "\n",
    }
    const format = process.stdout.isTTY ? formatDiagnosticsWithColorAndContext : formatDiagnostics
    if (found.length > 0) fs.writeSync(1, format(found, host))
    await api.close()
    return code
  } finally {
    close()
  }
}
