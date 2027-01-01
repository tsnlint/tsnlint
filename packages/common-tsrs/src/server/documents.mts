// The documents the language clients of one tsrs hold open. A server takes each document from one
// client, by one count of versions; where two hold the same file (two Claude Code sessions with no
// window open), it is opened once, closed with the last, and reads the text last written.
import * as MutableRef from "effect/MutableRef"
import { field, stringOf, withEntry, withoutEntry } from "#/values"

/** A change as a client sends it: a range's new text, or the whole text without a range. */
interface Change {
  readonly range?: { readonly start: Position; readonly end: Position }
  readonly text: string
}

interface Position {
  readonly line: number
  readonly character: number
}

/** A document, as the server holds it and as each client does. */
interface Held {
  readonly version: number
  readonly texts: ReadonlyMap<object, string>
}

/** The documents of one server. */
export interface Documents {
  /** A document notification of `client`'s passed on; false when `method` is none. */
  readonly heard: (client: object, method: string, params: unknown) => boolean
  /** `client` gone: what it alone held is closed. */
  readonly left: (client: object) => void
}

/** Whether `value` is a change a client can send: its text, a range or none. */
const isChange = (value: unknown): value is Change => typeof field(value, "text") === "string"

/** `position` in `text` as an index: lines end at \n, \r\n or \r; characters are UTF-16 units. */
const indexOf = (text: string, { line, character }: Position): number => {
  const breaks = text.matchAll(/\r\n|\n|\r/gu)
  // * The first line + 1 breaks, read as far as they go: no more of the text than the position's.
  const found = Array.from(
    { length: Math.min(line, text.length) + 1 },
    (): RegExpExecArray | undefined => breaks.next().value,
  )
  const before = line === 0 ? undefined : found[line - 1]
  if (before === undefined && line > 0) return text.length
  const start = before === undefined ? 0 : before.index + before[0].length
  return Math.min(start + character, found[line]?.index ?? text.length)
}

/** `text` once `changes` are made, one after another. */
export const changed = (text: string, changes: ReadonlyArray<Change>): string =>
  changes.reduce(
    (now, change) =>
      change.range === undefined
        ? change.text
        : now.slice(0, indexOf(now, change.range.start)) +
          change.text +
          now.slice(indexOf(now, change.range.end)),
    text,
  )

/** The documents of one server, `tell` sending it a notification. */
export const documents = (tell: (method: string, params: unknown) => void): Documents => {
  const held = MutableRef.make<ReadonlyMap<string, Held>>(new Map())

  const put = (uri: string, document: Held): void => {
    MutableRef.set(held, withEntry(MutableRef.get(held), uri, document))
  }

  /** `document` as its text is now, `text`, told to the server whole; the same, one version on. */
  const whole = (uri: string, document: Held, text: string): Held => {
    const version = document.version + 1
    tell("textDocument/didChange", {
      textDocument: { uri, version },
      contentChanges: [{ text }],
    })
    return { ...document, version }
  }

  const close = (client: object, uri: string): void => {
    const document = MutableRef.get(held).get(uri)
    if (document?.texts.has(client) !== true) return
    const texts = withoutEntry(document.texts, client)
    if (texts.size > 0) {
      put(uri, { ...document, texts })
      return
    }
    MutableRef.set(held, withoutEntry(MutableRef.get(held), uri))
    tell("textDocument/didClose", { textDocument: { uri } })
  }

  return {
    heard: (client, method, params) => {
      const textDocument = field(params, "textDocument")
      const uri = stringOf(field(textDocument, "uri"))
      const given = field(params, "contentChanges")
      const contentChanges = Array.isArray(given) ? given.filter(isChange) : []
      switch (method) {
        case "textDocument/didOpen": {
          if (uri === undefined) return true
          const text = stringOf(field(textDocument, "text")) ?? ""
          const document = MutableRef.get(held).get(uri)
          if (document === undefined) {
            put(uri, { version: 1, texts: new Map([[client, text]]) })
            tell(method, {
              textDocument: {
                ...(typeof textDocument === "object" && textDocument !== null && textDocument),
                version: 1,
              },
            })
          } else {
            put(
              uri,
              whole(uri, { ...document, texts: withEntry(document.texts, client, text) }, text),
            )
          }
          return true
        }
        case "textDocument/didChange": {
          const document = uri === undefined ? undefined : MutableRef.get(held).get(uri)
          const before = document?.texts.get(client)
          if (uri === undefined || document === undefined || before === undefined) return true
          const text = changed(before, contentChanges)
          const texts = withEntry(document.texts, client, text)
          if (texts.size > 1) {
            put(uri, whole(uri, { ...document, texts }, text))
          } else {
            const version = document.version + 1
            put(uri, { version, texts })
            tell(method, { textDocument: { uri, version }, contentChanges })
          }
          return true
        }
        case "textDocument/didClose": {
          if (uri !== undefined) close(client, uri)
          return true
        }
        default: {
          return false
        }
      }
    },
    left: (client) => {
      ;[...MutableRef.get(held).keys()].forEach((uri) => {
        close(client, uri)
      })
    },
  }
}
