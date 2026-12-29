// How this extension is bundled for VS Code's extension host, as the other local extensions are:
// its sources and what they import (Effect) in one CommonJS file,
// dist/extension.cjs, the extension's `main`, which the host requires, giving it the `vscode`
// module; Node's own modules stay requires (platform node), for VS Code's Node 24. Unminified,
// every comment but a legal one left out. `rolldown -c` (`pnpm run build`) reads it.
import { defineConfig } from "rolldown"

export default defineConfig({
  input: "src/extension.ts",
  platform: "node",
  external: ["vscode"],
  transform: { target: "node24" },
  output: {
    file: "dist/extension.cjs",
    format: "cjs",
    // One file, the `main` VS Code requires.
    codeSplitting: false,
    comments: { legal: true, annotation: false, jsdoc: false },
  },
})
