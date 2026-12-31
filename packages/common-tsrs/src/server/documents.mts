// The documents the language clients of one tsrs hold open. A server takes each document from one
// client, by one count of versions; where two hold the same file (two Claude Code sessions with no
// window open), it is opened once, closed with the last, and reads the text last written.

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
  version: number
  readonly texts: Map<object, string>
}

/** The parameters of the three document notifications, as far as they are read here. */
interface Params {
  readonly textDocument: { readonly uri: string; readonly text?: string }
  readonly contentChanges?: ReadonlyArray<Change>
}

/** `position` in `text` as an index: lines end at \n, \r\n or \r; characters are UTF-16 units. */
const indexOf = (text: string, position: Position): number => {
  const ends = /\r\n|\n|\r/gu
  let start = 0
  for (let line = 0; line < position.line; line += 1) {
    const end = ends.exec(text)
    if (end === null) return text.length
    start = end.index + end[0].length
  }
  const next = ends.exec(text)
  return Math.min(start + position.character, next?.index ?? text.length)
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
export const documents = (tell: (method: string, params: unknown) => void) => {
  const held = new Map<string, Held>()

  const whole = (uri: string, document: Held, text: string): void => {
    document.version += 1
    tell("textDocument/didChange", {
      textDocument: { uri, version: document.version },
      contentChanges: [{ text }],
    })
  }

  const close = (client: object, uri: string): void => {
    const document = held.get(uri)
    if (document?.texts.delete(client) !== true || document.texts.size > 0) return
    held.delete(uri)
    tell("textDocument/didClose", { textDocument: { uri } })
  }

  return {
    /** A document notification of `client`'s passed on; false when `method` is none. */
    heard: (client: object, method: string, params: unknown): boolean => {
      const { textDocument, contentChanges = [] } = (params ?? {}) as Params
      switch (method) {
        case "textDocument/didOpen": {
          const { uri, text = "" } = textDocument
          const document = held.get(uri)
          if (document === undefined) {
            held.set(uri, { version: 1, texts: new Map([[client, text]]) })
            tell(method, { textDocument: { ...textDocument, version: 1 } })
          } else {
            document.texts.set(client, text)
            whole(uri, document, text)
          }
          return true
        }
        case "textDocument/didChange": {
          const document = held.get(textDocument.uri)
          const before = document?.texts.get(client)
          if (document === undefined || before === undefined) return true
          const text = changed(before, contentChanges)
          document.texts.set(client, text)
          if (document.texts.size > 1) {
            whole(textDocument.uri, document, text)
          } else {
            document.version += 1
            tell(method, {
              textDocument: { uri: textDocument.uri, version: document.version },
              contentChanges,
            })
          }
          return true
        }
        case "textDocument/didClose": {
          close(client, textDocument.uri)
          return true
        }
        default: {
          return false
        }
      }
    },
    /** `client` gone: what it alone held is closed. */
    left: (client: object): void => {
      for (const uri of [...held.keys()]) close(client, uri)
    },
  }
}
