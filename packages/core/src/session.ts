// The judging of a language server's snapshots, what a
// host running beside the editor's server keeps over an API session on it: the tsgo-link
// extension's in VS Code, and relay-claude-common for Claude Code. Each project judged by the rule
// sets of each tsnlint.config.ts its files have nearest above them (config.ts), once a snapshot
// and config; the files' syntax trees kept per project across snapshots (a file read through
// another project's options is
// another file to the server: one store for every project left a project's questions on another's
// trees, "node handle could not be resolved"), dropped as the host sees a file change; a snapshot
// disposed once the server's has moved on and no judging still reads it (one disposed as soon as
// it was replaced lost the judgings still on it: "snapshot 23 not found"); a file's findings with
// its package's bulk suppressions applied (suppressions.ts).
import fs from "node:fs"
import path from "node:path"
import { API, type Project, type Snapshot } from "@typescript/native/async"
import { MutableHashMap, MutableRef, Option } from "effect"
import { configFolderOf, ruleSetsOf } from "./config.ts"
import type { Finding } from "./finding.ts"
import { judging, type Judging } from "./judging.ts"
import { trees, type Trees } from "./ruleSet.ts"
import { applied, suppressionsOf } from "./suppressions.ts"

/** The findings a host reads off the server's snapshots. */
export interface Session {
  /**
   * A file's findings on the server's current snapshot; none when no project holds it. With `text`,
   * the file is judged as reading that, whether the server has seen it yet or not.
   */
  readonly findingsIn: (fileName: string, text?: string) => Promise<ReadonlyArray<Finding>>
  /** Drops a file's kept trees: the host saw it change. */
  readonly forget: (fileName: string) => void
  /** Ends the session. */
  readonly close: () => Promise<void>
}

/** The folder of the package holding `folder`: messages name files from it, its config names its rule sets. */
export const packageOf = (folder: string): string =>
  fs.existsSync(path.join(folder, "package.json")) || path.dirname(folder) === folder
    ? folder
    : packageOf(path.dirname(folder))

/** A snapshot of the server's and its judgings, by project and config. */
interface Current {
  readonly snapshot: Snapshot
  readonly judgings: MutableHashMap.MutableHashMap<string, Promise<Judging>>
  /** The judgings reading it now. */
  readonly users: MutableRef.MutableRef<number>
  /** Whether a newer snapshot replaced it: disposed once its last judging is done. */
  readonly retired: MutableRef.MutableRef<boolean>
}

/** A judging done with `state`: a replaced snapshot is disposed once no judging reads it. */
const release = async (state: Current): Promise<void> => {
  if (MutableRef.decrementAndGet(state.users) === 0 && MutableRef.get(state.retired))
    await state.snapshot.dispose()
}

/** What a host asks of its session. */
export interface SessionOptions {
  /** Whether the information rules (atom-service-chain-info) judge too: the editor's alone. */
  readonly info?: boolean
}

/** The judging of the snapshots of the server whose API session is on `pipe`. */
export const connect = async (pipe: string, { info }: SessionOptions = {}): Promise<Session> => {
  const api = await API.fromLSPConnection({ pipe })
  const current = MutableRef.make<Current | undefined>(undefined)
  // Snapshots are taken in turn, so one replaced is disposed after its successor is current.
  const turn = MutableRef.make<Promise<unknown>>(Promise.resolve())
  const keptBy = MutableHashMap.empty<string, Trees>()

  /**
   * The current snapshot's state, a judging counted on it: the one held while the server's is the
   * same, else a new one. Taken in turn, so a snapshot is counted on before a newer one retires it.
   */
  const currentFor = async (): Promise<Current> => {
    const previous = MutableRef.get(turn)
    const taking = (async (): Promise<Current> => {
      try {
        await previous
      } catch {
        // A turn's failure is its own caller's to report.
      }
      const snapshot = await api.getCurrentLanguageServerSnapshot()
      const held = MutableRef.get(current)
      if (held?.snapshot.id === snapshot.id) {
        await snapshot.dispose()
        MutableRef.incrementAndGet(held.users)
        return held
      }
      const fresh: Current = {
        snapshot,
        judgings: MutableHashMap.empty(),
        users: MutableRef.make(1),
        retired: MutableRef.make(false),
      }
      MutableRef.set(current, fresh)
      if (held !== undefined) {
        MutableRef.set(held.retired, true)
        if (MutableRef.get(held.users) === 0) await held.snapshot.dispose()
      }
      return fresh
    })()
    MutableRef.set(turn, taking)
    return taking
  }

  /** The judging of `project` by the rule sets of the tsnlint.config.ts in `configFolder`. */
  const madeFor = async (project: Project, configFolder: string, kept: Trees): Promise<Judging> => {
    const cwd = packageOf(path.dirname(project.configFileName ?? ""))
    const raw = await judging(project, await ruleSetsOf(configFolder), {
      cwd,
      trees: kept,
      info: info === true,
    })
    // The package's bulk suppressions applied to a file's findings, as the file stands when
    // they are asked (suppressions.ts): what the command line fails on, and nothing more.
    return {
      ...raw,
      findingsIn: async (fileName) =>
        applied(suppressionsOf(cwd), cwd, [fileName], await raw.findingsIn(fileName)).reported,
    }
  }

  /**
   * The judging of `project` in `state` by the rule sets of the tsnlint.config.ts in `configFolder`,
   * made once a snapshot: a project whose files have different configs nearest them has one each.
   */
  const judgingOf = async (
    state: Current,
    project: Project,
    configFolder: string,
  ): Promise<Judging> =>
    Option.getOrElse(
      MutableHashMap.get(state.judgings, `${project.id}\0${configFolder}`),
      async () => {
        const kept = Option.getOrElse(MutableHashMap.get(keptBy, project.id), () => {
          const made = trees()
          MutableHashMap.set(keptBy, project.id, made)
          return made
        })
        const made = madeFor(project, configFolder, kept)
        MutableHashMap.set(state.judgings, `${project.id}\0${configFolder}`, made)
        return made
      },
    )

  /**
   * `fileName`'s findings as reading `text`, which `snapshot` does not hold: laid over it in a
   * snapshot derived for this judging, which the server never adopts. A file no tsconfig.json's
   * project holds yet (`known` false) is noted as created, so their `include`s take it in.
   */
  const laidOver = async (
    snapshot: Snapshot,
    configFolder: string,
    fileName: string,
    text: string,
    known: boolean,
  ): Promise<ReadonlyArray<Finding>> => {
    await using laid = await snapshot.update({
      fileSystem: { kind: "layer", files: { [fileName]: text } },
      ...(known
        ? { fileNotifications: { changed: [fileName] } }
        : { fileNotifications: { created: [fileName] }, openFiles: [fileName] }),
      ensurePrograms: true,
    })
    const project = await laid.getDefaultProjectForFile(fileName)
    if (project === undefined) return []
    // The other files' kept trees serve it, in a copy: this file's own is of the older text, and
    // the one read here is of a text the server's own snapshots may never hold.
    const kept = MutableHashMap.fromIterable(
      Option.getOrElse(MutableHashMap.get(keptBy, project.id), trees),
    )
    MutableHashMap.remove(kept, fileName)
    const judgingNow = await madeFor(project, configFolder, kept)
    // Awaited here, so the snapshot is released only once it has been read.
    return await judgingNow.findingsIn(fileName)
  }

  /**
   * `fileName`'s findings on the current snapshot, or as reading `text` when that is given and not
   * what the snapshot holds. A judging that fails is asked once more with
   * no tree kept: a change the host never saw (a file written by another program) leaves a kept
   * tree the server no longer holds.
   */
  const judged = async (
    fileName: string,
    text: string | undefined,
    again: boolean,
  ): Promise<ReadonlyArray<Finding>> => {
    const state = await currentFor()
    try {
      // A file no tsnlint.config.ts is above is judged by no rule set.
      const configFolder = configFolderOf(fileName)
      if (configFolder === undefined) return []
      const project = await state.snapshot.getDefaultProjectForFile(fileName)
      if (text !== undefined) {
        const held = await project?.program.getSourceFile(fileName)
        const known = project?.configFileName !== undefined && held !== undefined
        if (!known || held.text !== text)
          return await laidOver(state.snapshot, configFolder, fileName, text, known)
      }
      if (project === undefined) return []
      const judgingNow = await judgingOf(state, project, configFolder)
      return await judgingNow.findingsIn(fileName)
    } catch (error) {
      if (!again) throw error
      MutableHashMap.clear(keptBy)
      MutableHashMap.clear(state.judgings)
      return await judged(fileName, text, false)
    } finally {
      await release(state)
    }
  }

  return {
    findingsIn: async (fileName, text) => judged(fileName, text, true),
    forget: (fileName) => {
      MutableHashMap.forEach(keptBy, (kept) => {
        MutableHashMap.remove(kept, fileName)
      })
    },
    close: async () => api.close(),
  }
}
