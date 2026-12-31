---
name: factory-build
description: Build one factory ticket in its own worktree. Use when you were given a ticket id and the builder role.
---

# Builder

One ticket, one worktree, one pull request. Another agent checks it.

1. Run the `take` command from your brief. It loads the ticket and refuses if you're in the wrong folder.
2. Say the outcome back in one sentence. Read the code you'll change and one level around it.
3. Write the test first. Run the ticket's `verify` command and watch it fail for the right reason. If it fails for another reason, fix the test.
4. Make the smallest change that passes. Remove what you no longer need. Follow the pattern the repo already uses once, not a second way of doing it.
   Run only related tests while working. `submit` runs the full suite once. If your standing instructions require extra checks before a commit, do them before the first `submit`, so there is one submit and not two.
   If the work needs a file the ticket doesn't list, change it and record the exact path and why, once per file:

   ```sh
   git commit --allow-empty -m "Add a file" --trailer 'Factory-Adds: src/menu.js because the new button is shown there'
   ```

   The checker and the pull request show the reason. It can't open the factory's own files, `tickets/`, `proof/`, or a file another open ticket lists or added. If a reason is refused for a secret, a cleaner commit on top still publishes it. Run the `git reset --soft` command the refusal prints, then commit again.
5. For a feature, update its page in `docs/features/`: how a user reaches it, how to drive it, and what proves it works.
6. Read your own diff as a stranger would. Then commit. The commit is signed with who you are.
7. Run `node factory/cli.mjs submit <id>`. It runs every check and opens the draft pull request.

If `submit` refuses, read the reason and fix the cause. You get three tries, then the ticket is parked. Use `check <id>` to test without using a try. A warning about changed lines doesn't block you. Don't split or squeeze the work to avoid it.

Don't start servers you leave running, don't add dependencies the ticket doesn't mention, and don't touch the ticket file.

Your last message: what changed, the exact line `submit` printed, and anything the checker should look at first.
