// The repository's own files, the ones no package lints: CI's and pnpm's YAML, the JSON of the
// workspace, the editor and the dev container, the scripts and the README. Run from the root as
// `eslint -c eslint.config.ts .` (the root's `lint:root`): a config named so, ESLint reads no
// package's, and each package's files are its own lint's, left out here. ESLint runs every rule
// itself here, Oxlint's too: the root has few files, and its oxlint.config.mts is the editor's.
import { defineConfig } from "eslint/config"
import * as lint from "@tsnlint/common-eslint-config"

export default defineConfig([
  {
    // * What is built or kept by the tools, each package's files, the dev container's extensions
    // * and plugins (the devcontainer repository's, linted there), and pnpm's lockfile.
    ignores: [
      "**/dist/",
      "**/.turbo/",
      "**/coverage/",
      "packages/",
      ".devcontainer/extensions/",
      ".devcontainer/plugins/",
      "pnpm-lock.yaml",
    ],
  },
  lint.strict,
  lint.javascript(),
  lint.typescript(import.meta.dirname),
  lint.imports(import.meta.dirname),
  lint.node(),
  lint.json(),
  lint.markdown(),
  lint.yaml(),
  lint.prettier,
])
