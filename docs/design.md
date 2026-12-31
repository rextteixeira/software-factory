# Design notes

Why the factory is built this way, and what it can't do.

## Who does what

| Job | Agent | Why |
| --- | --- | --- |
| Lead | Claude Opus 5.6 | Deciding what to build and judging evidence take care. Long planning chats can consume much of Claude’s allowance. |
| Builder, hard | Claude Opus 5.6 | Reserve its reasoning capacity for tricky logic and design decisions. |
| Builder, normal or small in the full lane | Codex, GPT-6.3 Astra | Well-defined coding work suits Codex, even when the consequences warrant extra checks. |
| Builder, small in the fast lane | Codex or Antigravity | Both can handle short, clear edits. Share them across separate usage limits. |
| Checker, fast lane | Antigravity, or Claude or Codex if Antigravity built | One independent agent can run the app and inspect the code. Antigravity has browser access. |
| Verifier, full lane | Antigravity, Gemini Helium, or Codex if Antigravity built | Use browser access for proof while keeping a separate reviewer. |
| Reviewer, full lane | Claude for Codex or Antigravity builds, Codex for Claude builds | A different model can catch assumptions the builder missed. |
| Gardener | Codex, checked by the other two | Saves Claude's limit for judgment |
| Pass or fail | `factory/cli.mjs` | A script can't be talked round |

Difficulty guides assignment. Risk controls how much checking the change needs. When two builders fit equally well, the least recent submitter goes first. An agent with no submissions goes first, with Codex first if both are new. The fallback fast checker follows the same rule using evidence, reviews and send-backs. The script reads the local ledger and excludes everyone who built any part from checking.

These preferences are a starting point. Use `report` to compare workloads and send-backs as experience accumulates.

Models and effort levels are in `factory.config.json`.

## Decisions

- **Checks beat instructions.** Order of preference: make it impossible, let types refuse it, add a rule, add a test, write it down.
- **Build once, check once, merge.** Checking used to take far longer than building. Now one independent review is all a normal ticket needs, and it says what was run and what happened. GitHub still runs the tests again.
- **The full lane is the exception.** Only `risk: high`, `gates: yes`, a header that can't be read or a file path on the project's own `fullLane` list on main gets two checks. The lead judges the risk and says why in the ticket. Words inside the code don't count, because they caught ordinary changes. When the script can't read the ticket or the list, it picks full.
- **A second look covers the fix.** After a send-back, the same checker reads only what changed since. The new code still needs a new review, so no old approval carries over.
- **One big ticket beats several small ones.** Related changes go to one builder. Past 1500 changed lines the factory warns instead of refusing, so related work can stay together.
- **Problems travel together.** Whoever checks sends everything back at once. In the full lane both checks finish before the builder starts again. One round counts as one send-back.
- **Proof is tied to code.** The fingerprint covers every changed file. Changing one cancels the review and any evidence. Updating the branch from main keeps it, unless main changed the same file.
- **GitHub repeats the work.** It runs the checks, the new test against the old code, and every recorded command. It uses the gate from main, so a pull request can't loosen its own gate.
- **The ticket is the first commit and never changes.** Otherwise a builder could move the finish line.
- **The builder can add a forgotten file, in the open.** The path and reason sit in a `Factory-Adds` line on a commit in the branch, so GitHub sees them without the ticket changing. Whoever writes that line counts as a builder, and a new reason cancels older proof. Only this Mac knows the other open tickets, so `check` and `submit` compare with them and GitHub's `gate` doesn't.
- **The project's notes belong to the project.** In `AGENTS.md` and `CLAUDE.md` only the factory's part needs `gates: yes`. It counts as moved when a line of the project's notes ends up on its other side.
- **Tests must fail first.** For features and fixes, the new test runs against the old code and has to fail there.
- **Small problems don't restart a ticket.** The reviewer approves and leaves a note. The lead gathers notes into a later ticket.
- **An undo restores, it doesn't write.** Old code may break newer rules, so the gate skips the code rules for a file that is exactly what the reversal gives. It computes that with the same function as `undo`, so neither the ticket's words nor the builder can widen it. One extra edit brings every rule back for that file. Bringing back a removed secret or home folder path is always refused, also in lockfiles, binary files, the rules file and files with a dated exception.
- **The factory merges proven work, day and night.** `merge` checks everything itself, then saves two tags on GitHub: main just before the merge, and the ticket branch. The tags are never moved or deleted. `undo` computes the inverse of the merge against current main and starts a new ticket. History stays intact. External effects such as sent messages and live database writes need separate action.

## Changing the GitHub checks

`factory-checks.yml` and `factory-proof.yml` in `.github/workflows/` decide what GitHub runs. They are two files with one job each because GitHub counts a skipped check as passed, so no job here may ever be skipped. The GitHub login on Rex's Mac can't change files in that folder, and that is on purpose: no agent can switch the checks off. Don't give it the `workflow` permission. Rex adds each file once through links that `setup` prints.

To change it later, update the file in `factory/templates/workflows/` in a normal ticket with `gates: yes` and `.github/workflows/**` under `touch`. Before the ticket is proven, Rex opens the ticket's branch on GitHub, edits the real file there to match, and puts `Factory-Builder: rex none` in the commit description so the change is signed.

A project may have its own versions of these files, for example to run on a Mac. `install` never touches `.github`. An update copies the project's live files into its `factory/templates/workflows/`, so `doctor` and `protect` compare them with themselves. The live files only have to keep calling `gate` and `ci-checks`, in jobs called `proof` and `checks`.

## What this can't do

- **It can't tell Rex from their agents on GitHub.** They share one login. The command guard only reads commands, so an agent can avoid it on purpose, for example by keeping a GitHub query in a file. Then the pre-push hook still protects main, ticket branches and restore tags from a normal `git push`, but not from other tools or from `git push --mirror`, which doesn't tell the hook what it deletes. GitHub's own rules block unproven merges on public repos and with GitHub Pro. On a private repo without it, nothing on GitHub itself stops a raw merge.
- **Reviews and pictures rest on honesty.** GitHub repeats commands, not opinions. An agent set on forging a review could do it. The design stops shortcuts and mistakes, not a determined attacker.
- **A stranger can edit the checks in their own copy.** The repo is public, so anyone can open a pull request, and one that changes `.github` could fake a green result. It still can't merge itself. Never merge a pull request that touches `.github` unless you asked for it.
- **The guard needs trust.** In Antigravity, trusting the folder is enough. In Codex, trust the folder first, then approve the hook separately. Open Terminal in the project folder, run `codex`, type `/hooks`, and trust the hook that runs `factory/hooks/guard.mjs`. One approval covers the project's worktrees. Codex asks again if the hook's entry in `.codex/hooks.json` changes. Without approval, the guard stays off and the remaining protections are this repo's instructions, the git hooks and GitHub.
- **The Mac has to stay awake.** Agents run on this machine.

## Where the ideas come from

Lauren Tan's [pstack](https://github.com/cursor/plugins/tree/main/pstack), [verification example](https://github.com/poteto/verification-skill-example) and talks: checks over prose, proof over claims, one feature map, repeated mistakes become checks. The night shift's limits, stop switch and morning report come from an article on overnight Codex runs. Nothing here is copied from either.
