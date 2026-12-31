# @tsnlint/common-tsconfig

The compiler options this workspace's TypeScript projects extend. Private: not published.

- `base.json`: the checks every project takes.
- `node.json`: code Node runs as it is written, its types stripped.
- `browser.json`: code a bundler serves to browsers.
- `effect.json`: beside one of those, the Effect language service's diagnostics.

What checks them, the one TypeScript 7 server of the workspace, is `@tsnlint/common-tsrs`.
