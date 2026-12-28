# TSGo Link

The editor's TypeScript 7 server, made available to what else reads TypeScript: the rules on
TypeScript 7 and ESLint. The server is the one VS Code already runs, the workspace's build, Effect's
(`node_modules/.typescript7/tsc`, started by the TypeScript 7 extension,
`typescriptteam.native-preview`), so neither starts one of its own.

- **The rules on TypeScript 7**: each file judged by the rule sets of the `tsnlint.config.ts`
  nearest above it (in this repository, core's example rule set; any rule set elsewhere), by tsnlint's
  host (`@tsnlint/core`, bundled), which knows no rule set and none of them it. It opens
  an API session on the server each time the server starts and, as each TypeScript file's
  diagnostics come back, adds the rules' findings in a diagnostics collection of their own
  (`tsnlint`; each finding's source its rule set's name, its code the rule's). claude-link asks it
  for a file's findings (`tsgo-link.findings`), so Claude Code reads the same analysis.
- **ESLint**: API sessions on the same server for VS Code's ESLint server, so typescript-eslint's
  typed rules read the editor's program (`src/sessions.ts`, on `127.0.0.1:8893`).

Its log is the **TSGo Link** output channel.
