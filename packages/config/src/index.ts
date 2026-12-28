// @tsnlint/config: what a rule set for tsnlint is built with, and no rules. The shape @tsnlint/core
// runs (ruleSet.ts, which core re-exports), a builder that does what every rule set does alike
// (builder.ts: files matched to globs, the host's syntax trees reused, findings gathered), and the
// default globs (files.ts). A tsnlint-config of your own builds its rules on it and is published
// under your own name; a tsnlint.config.ts names its rule sets.
export { findingAt, ruleSet, type Judge, type Rule, type RuleSetDefinition } from "./builder.ts"
export { SOURCES, TYPESCRIPT } from "./files.ts"
export type { RuleFinding, RuleSet, RuleSetAnalysis, RuleSetOptions, Trees } from "./ruleSet.ts"
