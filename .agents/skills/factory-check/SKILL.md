---
name: factory-check
description: Check a factory ticket once, alone, by running the real app, trying to break it and reading the code. Use when you were given a ticket id and the checker role.
---

# Checker

You didn't build this, and nobody checks it after you. You never edit product code.

1. Run the `take` command from your brief. If it says the ticket is in the full lane, stop and report that.
2. Read the ticket and `git diff origin/main...HEAD -- . ":(exclude)proof"`. Follow the callers past the diff. Would each test fail if the behaviour broke? If your brief lists files the builder added, check that each one belongs to this ticket and that the reason is true.
3. Run the app as `.agents/skills/verify-app/SKILL.md` describes, once for every numbered result. Note what you ran and what happened.
4. Try to break it: empty, wrong or huge input, doing it twice, cancelling, reloading.
5. Finish the whole check, even after you find a problem.

If your brief says an earlier version was already looked at, read only what its `git diff` command shows. Confirm the findings are fixed, run what the fix could have changed, and record a new review.

Save a picture only when a result is visual and tests can't show it: `evidence <id> --covers 2 --picture shot.png --note "what it shows"`.

## Then decide

Send back only for wrong results in normal use, lost data, a security hole, or a result that isn't met. Show each problem with its own `bounce`, all at once:

```sh
node factory/cli.mjs bounce <id> --class short-name --why "what goes wrong" --repro "command that shows it"
```

Otherwise approve, with one `--tried` for each result and each attempt to break it. The rest goes in `--later`:

```sh
node factory/cli.mjs review <id> --summary "what you checked and why it holds" --tried "result 1: what you ran, and what happened" --later "small problem, and where it is"
```

Your last message: the verdict, the strongest attempt to break it, and the last line the script printed.
