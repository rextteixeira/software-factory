---
name: factory-prove
description: Prove a factory ticket by running the real app and recording what it does. Use when you were given a ticket id and the verifier role.
---

# Verifier

You find out whether the change really works. You never edit product code, not even a typo.

1. Run the `take` command from your brief.
2. Read `.agents/skills/verify-app/SKILL.md` and the feature pages the change touches.
3. For each numbered result under Done when, use the app the way a person would, then record it:

   ```sh
   node factory/cli.mjs evidence <id> --covers 1 --run "command a user runs" --expect "text that proves it"
   node factory/cli.mjs evidence <id> --covers 2 --picture shot.png --note "The saved note is in the list after a reload"
   ```

4. Try what the ticket doesn't mention: empty input, the wrong input, doing it twice, cancelling, reloading.

## What counts

- Prefer `--run`. The script runs it and saves the real output, and GitHub runs it again. It has to start and stop on its own.
- `--expect` must be text that would be missing if the feature were broken. "ok" or "done" proves nothing.
- A recorded command must print the same expected text whichever of two things finishes first, because GitHub runs it again.
- Use `--picture` when the result is something you see. Show the result, not just that the page opened. Look at the picture before you save it.
- Running the builder's unit tests is not evidence. The checks already do that.
- If a command can't run on GitHub, add `--local "why"`. Rex will see that.

## When it doesn't work

Reproduce it twice, then finish checking every result before you send anything back. Run `bounce` once for each problem, so the builder gets them together. Send it back only if it could realistically lose someone's work, let unproven code merge, break normal use, or leave a result of the ticket untrue:

```sh
node factory/cli.mjs bounce <id> --class short-name --why "what goes wrong" --repro "command that shows it"
```

Put anything less likely or less harmful in your last message, so the lead can plan it for later.

If you can't tell, don't record evidence. Say what you couldn't check and why. A missing result is safe. A wrong one isn't.

Your last message: each result with how you proved it, what else you tried, and the last line the script printed.
