// servers.ts: which installed tsnlint a file is judged by, on folders made for the test.
import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { after, test } from "node:test"
import { configFolderAbove, installedFor } from "./servers.ts"

const ROOT = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "tsnlint-vscode-"))
after(() => {
  fs.rmSync(ROOT, { recursive: true, force: true })
})

/** `text` written to `file` under the root, its folders made. */
const write = (file: string, text: string): void => {
  fs.mkdirSync(path.dirname(path.join(ROOT, file)), { recursive: true })
  fs.writeFileSync(path.join(ROOT, file), text)
}
/** A tsnlint of `version` installed in `folder`. */
const install = (folder: string, version: string): void => {
  write(
    `${folder}/node_modules/@tsnlint/core/package.json`,
    JSON.stringify({
      name: "@tsnlint/core",
      version,
      bin: { tsnlint: "./bin/tsnlint.js" },
      exports: { "./package.json": "./package.json" },
    }),
  )
}

test("a file's tsnlint is the one its nearest config's package has installed", () => {
  install("repo", "1.0.0")
  install("repo/packages/a", "2.0.0")
  write("repo/packages/a/tsnlint.config.ts", "")
  write("repo/packages/b/tsnlint.config.ts", "")

  const a = configFolderAbove(path.join(ROOT, "repo/packages/a/src/deep"))
  const b = configFolderAbove(path.join(ROOT, "repo/packages/b/src"))
  assert.equal(a, path.join(ROOT, "repo/packages/a"))
  assert.deepEqual(installedFor(a), {
    bin: path.join(ROOT, "repo/packages/a/node_modules/@tsnlint/core/bin/tsnlint.js"),
    version: "2.0.0",
  })
  assert.equal(installedFor(b ?? "")?.version, "1.0.0")
})

test("none without a config above the file, none where tsnlint is not installed", () => {
  write("bare/tsnlint.config.ts", "")
  assert.equal(configFolderAbove(path.join(ROOT, "elsewhere/src")), undefined)
  assert.equal(installedFor(path.join(ROOT, "bare")), undefined)
})
