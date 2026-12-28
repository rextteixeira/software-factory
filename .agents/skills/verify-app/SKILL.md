---
name: verify-app
description: How to start, drive and check this repo's real app. Use before recording evidence or when asked to run the app.
---

# Drive the app

This repo's app is a command line tool, `node factory/cli.mjs`. There is no server to start.

- **Ready check:** `node factory/cli.mjs selfcheck` prints `The factory's own files are valid.`
- **Try it safely:** `node test/helpers/sandbox.mjs` runs commands in a throwaway project with its own fake GitHub, so real tickets are never touched. `docs/features/README.md` has examples.
- **Evidence:** the printed output. Use `--run` with text that only appears when the feature works.
- **Clean up:** the sandbox deletes itself.

What the tool does, and what proves each part, is in `docs/features/README.md`.
