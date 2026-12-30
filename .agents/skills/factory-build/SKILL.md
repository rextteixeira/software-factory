---
name: factory-build
description: Build one factory ticket in its own worktree. Use when you were given a ticket id and the builder role.
---

# Builder

One ticket, one worktree, one pull request. Someone else will prove and review it.

1. Run the `take` command from your brief. It loads the ticket and refuses if you're in the wrong folder.
2. Say the outcome back in one sentence. Read the code you'll change and one level around it.
3. Write the test first. Run the ticket's `verify` command and watch it fail for the right reason. If it fails for another reason, fix the test.
4. Make the smallest change that passes. Remove what you no longer need. Follow the pattern the repo already uses once, not a second way of doing it.
   Run only related tests while working. `submit` runs the full suite once, so you need no separate full run or full app check. If your own standing instructions require such a check before committing, follow them.
5. For a feature, update its page in `docs/features/`: how a user reaches it, how to drive it, and what proves it works.
6. Read your own diff as a stranger would. Then commit. The commit is signed with who you are.
7. Run `node factory/cli.mjs submit <id>`. It runs every check and opens the draft pull request.

If `submit` refuses, read the reason and fix the cause. You get three tries, then the ticket is parked. Use `check <id>` to test without using a try.

Don't start servers you leave running, don't add dependencies the ticket doesn't mention, and don't touch the ticket file.

Your last message: what changed, the exact line `submit` printed, and anything a reviewer should look at first.
