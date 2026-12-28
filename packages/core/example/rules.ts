// An example rule set, built with @tsnlint/config: how a rule set of your own is written, and the
// one tsnlint judges itself by (tsnlint.config.ts). One rule, `await-thenable`: an `await` of a
// value that cannot be a promise, as typescript-eslint's rule of that name, kept small. Its types
// are asked of TypeScript 7's checker, every awaited value of a file in one request. A value of
// any, unknown or never type, a union or intersection, and a type parameter are left alone; for
// anything else, a type with no `then` is reported.
import { isAwaitExpression, type AwaitExpression, type Node } from "@typescript/native/ast"
import { TypeFlags, type Project } from "@typescript/native/async"
import { findingAt, ruleSet, TYPESCRIPT, type Judge, type RuleSet } from "@tsnlint/config"

/** The rule's name in its set. */
export const AWAIT_THENABLE = "await-thenable"

/** The types the rule leaves alone: those that may be a promise, or may not be asked. */
const UNDECIDED =
  TypeFlags.Any |
  TypeFlags.Unknown |
  TypeFlags.Never |
  TypeFlags.UnionOrIntersection |
  TypeFlags.Instantiable

/** Every `await` expression in `node` and below it. */
const awaitsIn = (node: Node): ReadonlyArray<AwaitExpression> => {
  const below = [...node.childrenIter()].flatMap(awaitsIn)
  return isAwaitExpression(node) ? [node, ...below] : below
}

/** The rule's judge of `project`: a file's awaits of values that cannot be a promise. */
const awaitThenable =
  ({ checker }: Project): Judge =>
  async (file) => {
    const awaits = awaitsIn(file)
    if (awaits.length === 0) return []
    const types = await checker.getTypeAtLocation(awaits.map((one) => one.expression))
    const thenable = await Promise.all(
      types.map(async (type) => {
        if ((type.flags & UNDECIDED) !== 0) return true
        const apparent = await checker.getApparentType(type)
        return (await checker.getPropertyOfType(apparent, "then")) !== undefined
      }),
    )
    return awaits
      .filter((_, index) => thenable[index] === false)
      .map((one) =>
        findingAt(
          file,
          one,
          AWAIT_THENABLE,
          "Unexpected `await` of a value that is not a promise.",
        ),
      )
  }

/** The example rule set for the package at `root`: `example/await-thenable` on its TypeScript. */
export const example = (root: string): RuleSet =>
  ruleSet({
    name: "example",
    root,
    rules: [{ files: TYPESCRIPT, judge: awaitThenable }],
  })
