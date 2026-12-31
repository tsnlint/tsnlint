// The package's one entry: what the rest of the workspace imports. What imports nothing (VS Code, a
// `tsc`, Claude Code's relay) starts the one file its command writes, `node_modules/.typescript7/tsc`.
export { apiOptions } from "./eslint/transport.mts"
export { programs, type Programs } from "./workspace.mts"
