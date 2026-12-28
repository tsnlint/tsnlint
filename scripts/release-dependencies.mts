// Before a public package is packed or published (CI, .github/workflows/ci.yml): each dependency it
// names on another public package of the workspace by pnpm's `workspace:` range written as the
// version that package is released as, `^1.2.3`, in the package's package.json, which is not
// committed. `npm publish`, which semantic-release runs, does not replace `workspace:` ranges, and
// the workspace's own versions are placeholders (0.0.0-semantically-released): a release's version
// lives in its tag alone. The version is the one CI's dry run found a dependency about to be
// released as (RELEASE_VERSIONS/<folder>, /tmp/release-versions/ unset), as it is released before
// the package, else its newest tag (`<folder>-v1.2.3`). A dependency on a private package, or on
// one never released, fails: the package could not be installed.
//
//   node scripts/release-dependencies.mts <folder under packages/>
import { execFileSync } from "node:child_process"
import fs from "node:fs"
import path from "node:path"

const ROOT = path.join(import.meta.dirname, "..")
const PACKAGES = path.join(ROOT, "packages")
/** Where CI's dry run writes the version each package is about to be released as. */
const PENDING = process.env.RELEASE_VERSIONS ?? "/tmp/release-versions"
/** The dependency fields a published package is installed by. */
const FIELDS = ["dependencies", "peerDependencies", "optionalDependencies"] as const

interface Manifest {
  readonly name: string
  readonly private?: boolean
  readonly [field: string]: unknown
}

const read = (file: string): Manifest => JSON.parse(fs.readFileSync(file, "utf8")) as Manifest

/** The workspace's packages under packages/, by name: their folder and whether they publish. */
const workspace = new Map(
  fs
    .readdirSync(PACKAGES)
    .filter((folder) => fs.existsSync(path.join(PACKAGES, folder, "package.json")))
    .map((folder) => {
      const manifest = read(path.join(PACKAGES, folder, "package.json"))
      return [manifest.name, { folder, published: manifest.private !== true }] as const
    }),
)

/** The version `folder`'s package is released as: about to be, else last. */
const releasedVersion = (folder: string): string | undefined => {
  const pending = path.join(PENDING, folder)
  if (fs.existsSync(pending)) return fs.readFileSync(pending, "utf8").trim()
  const tags = execFileSync("git", ["tag", "--list", `${folder}-v*`, "--sort=-v:refname"], {
    cwd: ROOT,
    encoding: "utf8",
  })
  return tags.split("\n")[0]?.slice(`${folder}-v`.length) || undefined
}

const folder = process.argv[2]
if (folder === undefined)
  throw new Error("usage: release-dependencies.mts <folder under packages/>")
const file = path.join(PACKAGES, folder, "package.json")
const manifest = read(file)

const written = Object.fromEntries(
  FIELDS.filter((field) => typeof manifest[field] === "object").map((field) => {
    const ranges = manifest[field] as Readonly<Record<string, string>>
    const pinned = Object.entries(ranges).map(([name, range]) => {
      if (!range.startsWith("workspace:")) return [name, range] as const
      const own = workspace.get(name)
      if (own?.published !== true)
        throw new Error(`${manifest.name}: ${field}.${name} is no public package of the workspace`)
      const version = releasedVersion(own.folder)
      if (version === undefined)
        throw new Error(`${manifest.name}: ${name} is not released yet (no ${own.folder}-v* tag)`)
      console.log(`${manifest.name}: ${field}.${name} ${range} -> ^${version}`)
      return [name, `^${version}`] as const
    })
    return [field, Object.fromEntries(pinned)]
  }),
)

fs.writeFileSync(file, `${JSON.stringify({ ...manifest, ...written }, null, 2)}\n`)
