// tsnlint: lint rules on TypeScript 7 with ESLint's semantics, run on TypeScript 7's own API
// rather than in ESLint. The host judges a project, the program the editor's language server holds
// (the tsgo-link extension, Claude Code's relay: `connect`) or a session of the command line's
// (`tsnlint`, src/cli.ts), by the rule sets the nearest tsnlint.config.ts above each file
// names. It knows no rule set, and no rule set imports it: a rule set fits the shape
// @tsnlint/config defines (re-exported from ruleSet.ts), on which it is built. It began in
// react-runtime's repository (2026-12-21), for that framework's rules.
export { CONFIG_FILE, configFolderOf, ruleSetsOf } from "./config.ts"
export { DIRECTIVE, FILE_DIRECTIVE, UNUSED_DIRECTIVE } from "./directives.ts"
export { relativeTo, ruleParts, type Finding } from "./finding.ts"
export { judging, type Judging, type JudgingOptions } from "./judging.ts"
export { FIELD } from "./off.ts"
export {
  isRuleSet,
  trees,
  type RuleFinding,
  type RuleSet,
  type RuleSetAnalysis,
  type RuleSetOptions,
  type Trees,
} from "./ruleSet.ts"
export { connect, packageOf, type Session, type SessionOptions } from "./session.ts"
export {
  applied,
  pruned,
  suppressing,
  suppressionsOf,
  SUPPRESSIONS_FILE,
  written,
  type Applied,
  type Suppressions,
} from "./suppressions.ts"
