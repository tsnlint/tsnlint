// The npm side of a new public package, done once by a maintainer (`pnpm run npm:setup`). CI
// publishes every release with npm's trusted publishing, so no machine keeps an npm login; but npm
// lets a package trust CI only once the package exists. So for each public package npm does not
// have, this publishes a placeholder and has the package trust this repository's CI workflow, each
// asked for first; npm has the login and each step confirmed in the browser.
//
// `--status` only looks, without a login, and speaks only when something is left to do: the dev
// container runs it as a window attaches (devcontainer.json's postAttachCommand). It never fails.
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { createInterface } from "node:readline/promises"

const ROOT = path.join(import.meta.dirname, "..")
const REGISTRY = (process.env.npm_config_registry ?? "https://registry.npmjs.org").replace(
  /\/$/u,
  "",
)
/** The workflow that publishes, in .github/workflows. */
const WORKFLOW = "ci.yml"
/** The placeholder's version: below any release. */
const PLACEHOLDER = "0.0.0-setup.0"
/** The first npm with `npm trust --allow-publish`. */
const TRUST_NPM = "^11.15.0"
/** How long `npm whoami` may take. */
const WHOAMI_MS = 30_000

interface Manifest {
  readonly name: string
  readonly private?: boolean
  readonly license?: string
  readonly repository: { readonly url: string }
}
interface Package {
  readonly folder: string
  readonly manifest: Manifest
}
/** What npm has of a package: nothing, only the placeholder, a release, or it did not say. */
type State = "missing" | "placeholder" | "released" | "unknown"

/** `key` of `value` when it is an object. */
const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined

/** Whether `value` is a package's manifest: its name, and its repository's URL. */
const isManifest = (value: unknown): value is Manifest =>
  typeof field(value, "name") === "string" &&
  typeof field(field(value, "repository"), "url") === "string"

/** The manifest in `folder` under packages/, undefined where it is none. */
const manifestIn = (folder: string): Manifest | undefined => {
  const manifest: unknown = JSON.parse(
    fs.readFileSync(path.join(ROOT, "packages", folder, "package.json"), "utf8"),
  )
  return isManifest(manifest) ? manifest : undefined
}

const publicPackages = (): ReadonlyArray<Package> =>
  fs
    .readdirSync(path.join(ROOT, "packages"))
    .filter((folder) => fs.existsSync(path.join(ROOT, "packages", folder, "package.json")))
    .flatMap((folder): ReadonlyArray<Package> => {
      const manifest = manifestIn(folder)
      return manifest === undefined || manifest.private === true ? [] : [{ folder, manifest }]
    })

const stateOf = async (name: string): Promise<State> => {
  try {
    const response = await fetch(`${REGISTRY}/${name.replace("/", "%2f")}`, {
      signal: AbortSignal.timeout(5000),
    })
    if (response.status === 404) return "missing"
    if (!response.ok) return "unknown"
    const versions = field(await response.json(), "versions")
    const released = typeof versions === "object" && versions !== null ? Object.keys(versions) : []
    // Below any release: ours, and the stub npm adds for staged publishing (0.0.0-stage).
    return released.some((version) => !version.startsWith("0.0.0-")) ? "released" : "placeholder"
  } catch {
    return "unknown"
  }
}

/** Runs a command in this terminal; whether it succeeded. */
const run = (command: string, args: ReadonlyArray<string>, cwd = os.tmpdir()): boolean =>
  spawnSync(command, args, { cwd, stdio: "inherit" }).status === 0

/** `owner/name` on GitHub, from the package's own repository field. */
const repositoryOf = ({ repository }: Manifest): string => {
  const found = /github\.com\/(?<repository>[^/]+\/[^/]+?)(?:\.git)?$/u.exec(repository.url)?.groups
    ?.repository
  if (found === undefined) throw new Error(`no GitHub repository in ${repository.url}`)
  return found
}

const publishPlaceholder = ({ manifest }: Package): boolean => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), "npm-setup-"))
  try {
    const { name, license, repository } = manifest
    const description = "A placeholder: the first release is on its way."
    fs.writeFileSync(
      path.join(folder, "package.json"),
      JSON.stringify({ name, version: PLACEHOLDER, description, license, repository }, null, 2),
    )
    fs.writeFileSync(path.join(folder, "README.md"), `# ${name}\n\n${description}\n`)
    // npm publishes a prerelease only under a named tag; the first release takes `latest`.
    return run("npm", ["publish", "--access", "public", "--tag", "setup"], folder)
  } finally {
    fs.rmSync(folder, { recursive: true, force: true })
  }
}

/** Whether the workflow's release steps name the package's folder. */
const releasedByCI = (folder: string): boolean => {
  const workflow = fs.readFileSync(path.join(ROOT, ".github", "workflows", WORKFLOW), "utf8")
  const lists = [...workflow.matchAll(/for pkg in (?<list>[^\n;]+)/gu)].map(
    (match) => match.groups?.list ?? "",
  )
  return lists.length > 0 && lists.every((list) => list.trim().split(/\s+/u).includes(folder))
}

const packages = await Promise.all(
  publicPackages().map(async (one) => ({ ...one, state: await stateOf(one.manifest.name) })),
)
const missing = packages.filter(({ state }) => state === "missing" || state === "placeholder")

const status = (): void => {
  if (missing.length === 0) return
  missing.forEach(({ manifest, state }) => {
    console.log(
      state === "missing"
        ? `${manifest.name} isn't on npm yet, so CI can't publish it.`
        : `${manifest.name} has only its placeholder on npm: CI's first release is still to come.`,
    )
  })
  console.log("Maintainers: pnpm run npm:setup (README, Releasing)")
}

/** The answer to `question`, asked in this terminal: whether it is yes. */
const terminal = async (question: string): Promise<boolean> => {
  const lines = createInterface({ input: process.stdin, output: process.stdout })
  const answer = await lines.question(`${question} (y/N) `)
  lines.close()
  return /^y(?:es)?$/iu.test(answer.trim())
}

/** `one` set up on npm, each step asked first: whether it was; undefined once npm refused one. */
const setUpOne = async (one: Package & { readonly state: State }): Promise<boolean | undefined> => {
  const { name } = one.manifest
  const repository = repositoryOf(one.manifest)
  if (one.state === "missing") {
    if (!(await terminal(`Publish the placeholder ${name}@${PLACEHOLDER} to npm, publicly?`))) {
      return false
    }
    if (!publishPlaceholder(one)) return undefined
  }
  if (!(await terminal(`Let ${repository}'s ${WORKFLOW} publish ${name}?`))) return false
  const trust = ["trust", "github", name, "--repo", repository, "--file", WORKFLOW]
  if (run("npx", ["--yes", `npm@${TRUST_NPM}`, ...trust, "--allow-publish", "--yes"])) return true
  console.error(`Not set up. If npm says it exists already, see README, Releasing.`)
  return false
}

/** Each of `left` set up in turn: whether every one was; undefined once npm refused one. */
const setUpAll = async (
  left: ReadonlyArray<Package & { readonly state: State }>,
): Promise<boolean | undefined> => {
  const [one, ...rest] = left
  if (one === undefined) return true
  const done = await setUpOne(one)
  if (done === undefined) return undefined
  const others = await setUpAll(rest)
  return others === undefined ? undefined : done && others
}

const setup = async (): Promise<boolean> => {
  const unknown = packages.filter(({ state }) => state === "unknown")
  if (unknown.length > 0) {
    console.error(`npm did not answer for ${unknown.map((one) => one.manifest.name).join(", ")}.`)
    return false
  }
  if (missing.length === 0) {
    console.log("Every public package is on npm. CI publishes the releases: nothing to do.")
    return true
  }
  if (!process.stdin.isTTY) {
    console.error("Run this in a terminal: it asks before each step.")
    return false
  }
  const whoami = spawnSync("npm", ["whoami"], {
    cwd: os.tmpdir(),
    stdio: "ignore",
    timeout: WHOAMI_MS,
  })
  if (whoami.status !== 0) {
    console.log("npm needs a login (it lasts two hours).")
    if (!run("npm", ["login"])) return false
  }
  const done = await setUpAll(missing)
  if (done === undefined) return false
  console.log(
    done
      ? "Done. Release from CI within two days: a trust setting not used by then expires."
      : "Not finished: run pnpm run npm:setup again for the rest.",
  )
  missing
    .filter((one) => !releasedByCI(one.folder))
    .forEach(({ folder }) => {
      console.log(`Before that release: add ${folder} to the "for pkg in" lists in ${WORKFLOW}.`)
    })
  return done
}

if (process.argv.includes("--status")) status()
else if (!(await setup())) process.exitCode = 1
