// @tsnlint/common-tsrs: ESLint finds a type-aware finding through the bridge, on a session of the
// workspace's one tsrs, with no server of its own.
import assert from "node:assert/strict"
import fs from "node:fs"
import { after, test } from "node:test"
import { fixture, lint, ownServerStarted } from "./tsrsFixture.ts"

const ROOT = fixture()

after(() => {
  fs.rmSync(ROOT, { recursive: true, force: true })
})

test("ESLint reads types on the workspace's tsrs, starting no server of its own", async () => {
  assert.deepEqual(await lint(ROOT), ["@typescript-eslint/no-unnecessary-type-assertion"])
  assert.equal(ownServerStarted(), false)
})
