// One shared process a workspace: a lock the kernel lets go of as its holder ends, however it ends, so
// none is ever left behind. Linux has names for sockets that are no files; macOS opens a file locked.
import fs from "node:fs"
import { createServer } from "node:net"

/** macOS's open(2) flag for an exclusive lock, which Node names no constant for. */
const O_EXLOCK = 0x20

/** Whether this process now holds the lock named `file`, for as long as it runs. */
export const locked = async (file: string): Promise<boolean> => {
  if (process.platform === "linux") {
    return new Promise((resolve) => {
      const lock = createServer()
      lock.once("error", () => {
        resolve(false)
      })
      lock.listen(`\0${file}`, () => {
        resolve(true)
      })
    })
  }
  if (process.platform !== "darwin") {
    throw new Error(`the shared tsrs runs on Linux and macOS, not on ${process.platform}`)
  }
  const { O_CREAT, O_NONBLOCK, O_RDWR } = fs.constants
  try {
    fs.openSync(file, O_RDWR | O_CREAT | O_NONBLOCK | O_EXLOCK, 0o600)
    return true
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EAGAIN") return false
    throw error
  }
}
