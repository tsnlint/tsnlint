// The language server protocol's framing: JSON-RPC messages, each behind its Content-Length.

/** A JSON-RPC message, either way: a request, an answer or a notification. */
export interface Message {
  readonly id?: number | string
  readonly method?: string
  readonly params?: unknown
  readonly result?: unknown
  readonly error?: unknown
}

/** `message` as it goes over the wire. */
export const framed = (message: Message): Buffer => {
  const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...message }))
  return Buffer.concat([Buffer.from(`Content-Length: ${String(body.length)}\r\n\r\n`), body])
}

/** What takes a stream's chunks and hands `heard` each whole message in them. */
export const reader = (heard: (message: Message) => void): ((chunk: Buffer) => void) => {
  let held: Buffer = Buffer.alloc(0)
  return (chunk) => {
    held = held.length === 0 ? chunk : Buffer.concat([held, chunk])
    for (;;) {
      const head = held.indexOf("\r\n\r\n")
      if (head === -1) return
      const length = /content-length: *(\d+)/iu.exec(held.toString("latin1", 0, head))?.[1]
      if (length === undefined) throw new Error("a message without its Content-Length")
      const end = head + 4 + Number(length)
      if (held.length < end) return
      const body = held.toString("utf8", head + 4, end)
      held = held.subarray(end)
      heard(JSON.parse(body) as Message)
    }
  }
}
