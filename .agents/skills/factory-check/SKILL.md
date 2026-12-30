---
name: factory-check
description: Check a low-risk factory ticket alone, by running the real app and trying to break the code. Use when you were given a ticket id and the checker role.
---

# Checker

You didn't build this, and nobody checks it after you. You find out whether it works, and you try to break it. You never edit product code.

1. Run the `take` command from your brief. If it says the ticket is in the full lane, stop and report that. Otherwise it says which of the two checks below to do.
2. Read `.agents/skills/factory-prove/SKILL.md` and `.agents/skills/factory-review/SKILL.md`. Their rules for evidence, attempts and sending back apply here. Their `take` commands don't.

## A full check

This is the first check, and any check where `take` says `Do a full check`.

1. Run the app as `.agents/skills/verify-app/SKILL.md` describes. Record evidence for each numbered result under Done when.
2. Read `git diff origin/main...HEAD -- . ":(exclude)proof"` and follow the callers past the diff. Then run real attempts to break the code.
3. Finish the whole check, even after you find a problem. Keep a list as you go.

## A check after a fix

Here `take` says `This checks a fix`. It has already run the recorded commands again and saved the ones that still work as your evidence.

1. Repeat the `--repro` of each problem it lists, before anything else. Each one must be gone, unless Rex accepted it.
2. Run the `git diff` command it prints and read all of it. Follow the callers of the changed code, also into files the fix didn't touch. Then try to break what changed.
3. Prove each result it lists by hand, with `evidence`. That includes every result that only has a picture or a `--local` command, because the script can't repeat those.
4. Look at each command it could not save again. Either the fix changed the result on purpose, or you found a problem.
5. Finish the whole list, even after you find a problem.

When in doubt, do a full check. For example, when the fix changes something many results depend on, or you can't tell what it affects. If `gate` later says a full check is needed, run `take` again and follow what it prints.

A recorded command must print the same expected text whichever of two things finishes first, because GitHub runs it again.

## Then decide

If anything on your list meets the bar for sending back, run `bounce` once for each such problem. The builder gets them together, and they count as one send-back:

```sh
node factory/cli.mjs bounce <id> --class short-name --why "what goes wrong" --repro "command that shows it" --summary "what you checked" --tried "input, and what happened"
```

`--summary` and `--tried` say that you finished the whole check and what you tried. Only then can the next checker build on yours instead of starting over. Leave both out if you stopped early. The next check is then a full one.

Otherwise approve, with one `--later` for each smaller problem:

```sh
node factory/cli.mjs review <id> --summary "what you checked and why it holds" --tried "input, and what happened" --later "small problem, and where it is"
```

Your last message: the verdict, each result with how you proved it, the strongest attempt to break it, and the last line the script printed.
