#!/usr/bin/env node
// The tsnlint command. In the repository that develops it, Node runs its TypeScript sources as they
// are (src/cli.ts), so a package's lint needs no build of tsnlint first; where a project
// installed it, under node_modules, where Node strips no types, its build runs (dist/, written as
// it is packed).
const developed = !import.meta.url.includes("/node_modules/")
await import(developed ? "../src/cli.ts" : "../dist/cli.js")
