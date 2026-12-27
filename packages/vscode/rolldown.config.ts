// How the extension is bundled for VS Code's extension host: its sources and what they import
// (Effect, the language client) in one CommonJS file, dist/extension.cjs, the extension's `main`,
// which the host requires, giving it the `vscode` module; Node's own modules stay requires
// (platform node), for VS Code's Node 24. Of tsnlint itself nothing is bundled: a workspace's own
// runs, in a process of its own (src/servers.ts). `rolldown -c` (`pnpm run build`) reads it.
import { defineConfig } from "rolldown"

export default defineConfig({
  input: "src/extension.ts",
  platform: "node",
  external: ["vscode"],
  transform: { target: "node24" },
  output: {
    file: "dist/extension.cjs",
    format: "cjs",
    codeSplitting: false,
    comments: { legal: true, annotation: false, jsdoc: false },
  },
})
