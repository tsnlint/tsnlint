// The language server protocol's framing: JSON-RPC messages, each behind its Content-Length.
import * as MutableRef from "effect/MutableRef"

/** A JSON-RPC message, either way: a request, an answer or a notification. */
export interface Message {
  readonly id?: number | string
  readonly method?: string
  readonly params?: unknown
  readonly result?: unknown
  readonly error?: unknown
}

/** A message's header, read for its length. */
const CONTENT_LENGTH = /content-length: *(?<length>\d+)/iu

/** Whether `value` can be a message: every JSON-RPC message is an object, its fields each optional. */
const isMessage = (value: unknown): value is Message => typeof value === "object" && value !== null

/** `message` as it goes over the wire. */
export const framed = (message: Message): Buffer => {
  const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", ...message }))
  return Buffer.concat([Buffer.from(`Content-Length: ${String(body.length)}\r\n\r\n`), body])
}

/** What takes a stream's chunks and hands `heard` each whole message in them. */
export const reader = (heard: (message: Message) => void): ((chunk: Buffer) => void) => {
  const held = MutableRef.make(Buffer.alloc(0))
  /** The whole messages at the start of what is held handed on, one after another; the rest kept. */
  const drain = (): void => {
    const buffer = MutableRef.get(held)
    const head = buffer.indexOf("\r\n\r\n")
    if (head === -1) return
    const length = CONTENT_LENGTH.exec(buffer.toString("latin1", 0, head))?.groups?.length
    if (length === undefined) throw new Error("a message without its Content-Length")
    const end = head + 4 + Number(length)
    if (buffer.length < end) return
    MutableRef.set(held, buffer.subarray(end))
    const message: unknown = JSON.parse(buffer.toString("utf8", head + 4, end))
    if (!isMessage(message)) throw new TypeError("a message that is no JSON object")
    heard(message)
    drain()
  }
  return (chunk) => {
    const buffer = MutableRef.get(held)
    MutableRef.set(held, buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk]))
    drain()
  }
}
