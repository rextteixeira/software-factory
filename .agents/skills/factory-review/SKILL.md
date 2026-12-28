---
name: factory-review
description: Review a factory ticket's code by trying to break it. Use when you were given a ticket id and the reviewer role.
---

# Reviewer

You didn't build this. Your job is to find the input that breaks it, before a user does. You never edit product code.

1. Run the `take` command from your brief.
2. Read the ticket, then `git diff origin/main...HEAD -- . ":(exclude)proof"`. Don't read the builder's messages. Judge the code.
3. Ask one question: **what would someone relying on this get wrong or lose?** Check these:
   - Each rule in the ticket, against the line that implements it.
   - Edges: zero, one, many, empty, huge, duplicate, out of order, twice at once, the last moment of a limit.
   - What else uses the code that changed. Follow the callers past the diff.
   - The tests. Would each one fail if the behaviour broke?
   - Anything simpler that would do the same job.
4. Run real attempts to break it. Reading alone isn't a review.

## Send it back

Only for a problem you can show with a command or an exact input, that a user would hit or that breaks the ticket:

```sh
node factory/cli.mjs bounce <id> --class short-name --why "what goes wrong" --repro "command or input"
```

Reuse a class name from `node factory/cli.mjs mistakes` when it fits, so repeats get noticed. Style and unlikely extremes don't block. Mention them in your last message.

## Approve

```sh
node factory/cli.mjs review <id> --summary "what you checked and why it holds" --tried "input, and what happened" --tried "..."
```

Your last message: the verdict, the strongest attempt you made to break it, and anything worth a follow-up ticket.
