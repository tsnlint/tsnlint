// A rule set built from its rules: what each judges and how, the rest done once for all of them. A
// rule names the files it judges as an ESLint config does, by globs from the rule set's root
// (`files`, `ignores`); its judge is made once a snapshot, from the project, and asked for each
// file it judges. The builder matches the files, reuses the syntax trees the host keeps (reading a
// file the host holds none of from the program, and keeping it), asks a file's tree only when a
// rule judges it, and gathers the findings of one file (the editor's) or of every file kept (the
// command line's). An information rule judges only when the host asks for those (the editor), its
// findings marked so.
import path from "node:path"
import type { Node, SourceFile } from "@typescript/native/ast"
import type { Project } from "@typescript/native/async"
import { MutableHashMap, Option } from "effect"
import { Minimatch } from "minimatch"
import { SOURCES } from "./files.ts"
import type { RuleFinding, RuleSet, RuleSetOptions } from "./ruleSet.ts"

/** A rule's judging of one file: its findings, each naming its rule. */
export type Judge = (
  file: SourceFile,
) => ReadonlyArray<RuleFinding> | Promise<ReadonlyArray<RuleFinding>>

/** A rule of a rule set: the files it judges, and its judge. */
export interface Rule {
  /** The files it judges, as globs from the rule set's root (ESLint's `files`): SOURCES unset. */
  readonly files?: ReadonlyArray<string>
  /** The files among those it leaves alone, as globs from the root (ESLint's `ignores`). */
  readonly ignores?: ReadonlyArray<string>
  /** Judged only when the host asks for information (the editor), its findings information. */
  readonly information?: boolean
  /** Its judge for one snapshot of `project`, made once and asked for each file it judges. */
  readonly judge: (project: Project, options: RuleSetOptions) => Judge | Promise<Judge>
}

/** A rule set to build: its name, the folder its rules' globs start from, and its rules. */
export interface RuleSetDefinition {
  /** The prefix its rules are named by: `<name>/<rule>`. */
  readonly name: string
  /** The folder the globs are matched from: a tsnlint.config.ts's `import.meta.dirname`. */
  readonly root: string
  readonly rules: ReadonlyArray<Rule>
}

/** Whether a file is one of `globs`, from `root`, as ESLint matches a config's `files`. */
const matcher = (root: string, globs: ReadonlyArray<string>): ((fileName: string) => boolean) => {
  const compiled = globs.map((glob) => new Minimatch(glob, { dot: true }))
  return (fileName) => {
    const relative = path.relative(root, fileName).replaceAll(path.sep, "/")
    return compiled.some((glob) => glob.match(relative))
  }
}

/** Whether `rule` judges a file: one of its files, none of its ignores. */
const judgedBy = (root: string, rule: Rule): ((fileName: string) => boolean) => {
  const files = matcher(root, rule.files ?? SOURCES)
  const ignores = matcher(root, rule.ignores ?? [])
  return (fileName) => files(fileName) && !ignores(fileName)
}

/** `found`, an information rule's findings, marked as information. */
const informing = (found: ReadonlyArray<RuleFinding>): ReadonlyArray<RuleFinding> =>
  found.map((finding) => ({ ...finding, severity: "information" }))

/** The rule set `definition` describes, as tsnlint runs it. */
export const ruleSet = ({ name, root, rules }: RuleSetDefinition): RuleSet => {
  const scoped = rules.map((rule) => ({ rule, judged: judgedBy(root, rule) }))
  const set: RuleSet = {
    name,
    analysis: async (project, options) => {
      const judges = await Promise.all(
        scoped
          .filter(({ rule }) => options.info || rule.information !== true)
          .map(async ({ rule, judged }) => ({
            judged,
            information: rule.information === true,
            judge: await rule.judge(project, options),
          })),
      )
      /** A file's syntax tree: the one the host keeps, else the program's, kept from then on. */
      const sourceOf = async (fileName: string): Promise<SourceFile | undefined> => {
        const held = Option.getOrUndefined(MutableHashMap.get(options.trees, fileName))
        if (held !== undefined) return held
        const read = await project.program.getSourceFile(fileName)
        if (read !== undefined) MutableHashMap.set(options.trees, fileName, read)
        return read
      }
      const findingsIn = async (fileName: string): Promise<ReadonlyArray<RuleFinding>> => {
        const judging = judges.filter(({ judged }) => judged(fileName))
        if (judging.length === 0) return []
        const file = await sourceOf(fileName)
        if (file === undefined) return []
        const found = await Promise.all(
          judging.map(async ({ judge, information }) => {
            const own = await judge(file)
            return information ? informing(own) : own
          }),
        )
        return found.flat()
      }
      return {
        findingsIn,
        findings: async (keep) => {
          const names = await project.program.getSourceFileNames()
          const found = await Promise.all(names.filter(keep).map(findingsIn))
          return found.flat()
        },
      }
    },
  }
  return Object.freeze(set)
}

/** A finding of `rule` at `node` in `file`: from the node's first token to its end. */
export const findingAt = (
  file: SourceFile,
  node: Node,
  rule: string,
  message: string,
): RuleFinding => ({
  rule,
  fileName: file.fileName,
  start: file.getLineAndCharacterOfPosition(node.getStart(file)),
  end: file.getLineAndCharacterOfPosition(node.end),
  message,
})
