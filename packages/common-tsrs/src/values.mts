// What comes from outside (JSON, the language server protocol's messages, a module's exports) read
// with its shape checked, not assumed; and the maps a MutableRef holds, replaced rather than changed.

/** `key` of `value` when it is an object. */
export const field = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, key) : undefined

/** `value` when it is a string. */
export const stringOf = (value: unknown): string | undefined =>
  typeof value === "string" ? value : undefined

/** `map` with `key` set to `value`. */
export const withEntry = <K, V>(map: ReadonlyMap<K, V>, key: K, value: V): ReadonlyMap<K, V> =>
  new Map([...map, [key, value]])

/** `map` without `key`. */
export const withoutEntry = <K, V>(map: ReadonlyMap<K, V>, key: K): ReadonlyMap<K, V> =>
  new Map([...map].filter(([one]) => one !== key))
