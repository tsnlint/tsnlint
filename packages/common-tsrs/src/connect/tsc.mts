// What stands where every tool looks for TypeScript 7 (install/link.mts puts it there): it starts no
// compiler, it connects to the workspace's one tsrs (server/server.mts).
//
//   --lsp [--stdio]     the language server protocol (VS Code, Claude Code's relay)
//   --api --async       an API session (tsnlint, react-runtime-lint)
//   --session           an API session's socket path as a line of JSON, held until stdin ends (ESLint);
//                       with --window, one that lasts as long as a VS Code window
//   --version           the tsrs's own answer, which compiles nothing
//   -b, -p              a type check or a build (compile.mts)
//
//   node tsc.mts <workspace>/node_modules/.typescript7 <@typescript/native's folder> ARGS...
import { execFileSync } from "node:child_process"
import { connect, type Socket } from "node:net"
import { programIn } from "#/workspace"
import { tsc } from "./compile.mts"
import { linked, session } from "./reach.mts"

/** How long tsrs may take to say its version. */
const VERSION_MS = 30_000

const [home = "", native = "", ...args] = process.argv.slice(2)

/** stdin and stdout joined to `socket`; the process ends with either. */
const joined = (socket: Socket): void => {
  process.stdin.pipe(socket)
  socket.pipe(process.stdout)
  socket.once("error", () => process.exit(1))
  socket.once("close", () => process.exit(0))
}

const main = async (): Promise<void> => {
  if (args.includes("--lsp")) {
    const socket = await linked(home)
    socket.write("lsp\n")
    joined(socket)
  } else if (args.includes("--session")) {
    const { pipe, close } = await session(home, args.includes("--window"))
    process.stdout.write(`${JSON.stringify({ pipe })}\n`)
    process.stdin.resume().once("end", () => {
      close()
      process.exit(0)
    })
  } else if (args.includes("--api")) {
    if (!args.includes("--async") || args.some((arg) => arg.startsWith("--callbacks"))) {
      throw new Error(
        "only the asynchronous API without file system callbacks reaches the shared tsrs",
      )
    }
    const { pipe } = await session(home)
    joined(connect(pipe))
  } else if (args[0] === "--version" || args[0] === "-v") {
    process.stdout.write(execFileSync(programIn(home), ["--version"], { timeout: VERSION_MS }))
  } else {
    process.exitCode = await tsc(home, native, args)
  }
}

try {
  await main()
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exit(1)
}
