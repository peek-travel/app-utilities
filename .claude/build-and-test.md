# Build / test commands

The canonical npm scripts:

```bash
npm run typecheck      # tsc --noEmit
npm run lint           # eslint .   (lint:fix to autofix)
npm run test           # vitest run
npm run test:coverage  # vitest run --coverage  (enforces the 95% gate)
npm run build          # tsup — dual ESM+CJS + .d.ts/.d.cts
npm run check:exports  # attw --pack .   (type-resolution for both module systems)
npm run check:publint  # publint
```

Sandbox quirks (this environment): `npm install` fails on a dependency
install-script spawn — use `npm install --ignore-scripts`. If the
`node_modules/.bin/*` shims fail to resolve, invoke the real binaries directly:
`node node_modules/typescript/bin/tsc --noEmit`,
`node node_modules/vitest/vitest.mjs run --coverage`,
`node node_modules/eslint/bin/eslint.js .`,
`node node_modules/tsup/dist/cli-default.js`.

Ensure test coverage remains above 95% (the Vitest gate enforces this on
lines/functions/branches/statements). Unless told otherwise, after everything is
done, run the linter and fix any errors.

# Review Checklist

## Once complete
- Review the new code for obvious duplication; simplify with helper functions.
- Run the linter, the type checker, and the unit tests (with coverage).
- Update `docs/internal/ARCHITECTURE.md` if the public surface, resources, or build changed.
- Update `docs/external/pricing-api.md` if the pricing surface changed, and
  `llms.txt` if the public entry points changed.
- Update the matching `docs/html/*.html` reference (`peek`/`cng`/`acme`) if any
  service class, public method, or data model in that domain changed.
- Record any caller-visible change (and, for breaking ones, the caller's required
  action) in `changelog.md` under `## Unreleased`. Write all consumer-facing doc
  copy per [`.claude/how-to-write-documentation.md`](./how-to-write-documentation.md).
- Before opening the PR, **ask the user whether to bump the version** (and to
  which new version). Never bump on your own; only apply a bump the user asks for,
  updating everything that names it — see [`versioning.md`](./versioning.md).
