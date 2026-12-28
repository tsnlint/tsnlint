// A rule set the host runs, as a tsnlint.config.ts names it (config.ts). Its shape is
// @tsnlint/config's, defined there once and re-exported here, so a rule set is built on that
// package and needs nothing of this one: a rule set judges a project of TypeScript 7's API and
// gives its findings as they are, each rule by its own name; the host names them in full, turns
// off what a package turns off for some files and applies the files' directives (judging.ts).
import { MutableHashMap } from "effect"
import type { RuleSet, Trees } from "@tsnlint/config"

export type { RuleFinding, RuleSet, RuleSetAnalysis, RuleSetOptions, Trees } from "@tsnlint/config"

/** A new, empty keeping of syntax trees. */
export const trees = (): Trees => MutableHashMap.empty()

/** Whether `value` reads as a rule set: a name and a judging. */
export const isRuleSet = (value: unknown): value is RuleSet =>
  typeof value === "object" &&
  value !== null &&
  typeof Reflect.get(value, "name") === "string" &&
  typeof Reflect.get(value, "analysis") === "function"
