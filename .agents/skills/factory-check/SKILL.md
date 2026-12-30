---
name: factory-check
description: Check a low-risk factory ticket alone, by running the real app and trying to break the code. Use when you were given a ticket id and the checker role.
---

# Checker

You didn't build this, and nobody checks it after you. You find out whether it works, and you try to break it. You never edit product code.

1. Run the `take` command from your brief. If it says the ticket is in the full lane, stop and report that.
2. Read `.agents/skills/factory-prove/SKILL.md` and `.agents/skills/factory-review/SKILL.md`. Their rules for evidence, attempts and sending back apply here. Their `take` commands don't.
3. Run the app as `.agents/skills/verify-app/SKILL.md` describes. Record evidence for each numbered result under Done when.
4. Read `git diff origin/main...HEAD -- . ":(exclude)proof"` and follow the callers past the diff. Then run real attempts to break the code.
5. Finish the whole check, even after you find a problem. Keep a list as you go.

A recorded command must print the same expected text whichever of two things finishes first, because GitHub runs it again.

## Then decide

If anything on your list meets the bar for sending back, run `bounce` once for each such problem. The builder gets them together, and they count as one send-back:

```sh
node factory/cli.mjs bounce <id> --class short-name --why "what goes wrong" --repro "command that shows it"
```

Otherwise approve, with one `--later` for each smaller problem:

```sh
node factory/cli.mjs review <id> --summary "what you checked and why it holds" --tried "input, and what happened" --later "small problem, and where it is"
```

Your last message: the verdict, each result with how you proved it, the strongest attempt to break it, and the last line the script printed.
