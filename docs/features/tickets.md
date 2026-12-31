# Tickets

**What it does.** Turns a goal into a small piece of work with a clear finish, on its own branch.

**How to get to it.** Rex describes a change to Claude. Claude runs `new`, `next`, `brief`, `status`, `finish` and `merge`. Builders run `take`, `check` and `submit`.

**How to drive it.**

```sh
node test/helpers/sandbox.mjs "node factory/cli.mjs status" "node factory/cli.mjs new tickets/TEMPLATE.md" "node factory/cli.mjs status" "node factory/cli.mjs brief T-001"
```

When Rex says “undo T-014”, run `node factory/cli.mjs undo T-014 --rex-said "undo T-014"`. Expect a new id and a `brief` command. The builder follows the new ticket’s Git commands, then submits for independent proof and review. Binary files such as PNGs are restored byte for byte and count as zero lines. The original ticket, proof and restore points stay in place. Undo the new ticket to restore the change. Conflicting later edits should produce file and ticket names without opening a branch.

An undo may bring back old code that today's code rules refuse, such as silenced checks, skipped tests or a file over the length limit. This covers only files that match the exact reversal, which the gate works out itself from the merged commit and main. Change anything else in such a file and `submit` applies every code rule to the whole file, for example `[silenced-check] src/old.mjs:1`. Only a ticket whose text is word for word what `undo` writes gets the allowance. An ordinary ticket called "Undo T-014" gets none, even if it quotes the undo commands. A secret or home folder path that was removed never comes back, also when another one replaced it. `undo` and the gate compare each file with main on its own, including lockfiles, pictures and `factory/rules.json`. Both use main's rules and the restored rules, so what either one catches in an exactly restored file is refused. Dated exceptions don't count here. If a file would gain a secret or a home folder path, also one that moved to another file, or if the text after one on the same line would change, `undo` exits 1, names the file and creates no ticket. If that happens, write a normal ticket that restores the rest without them. Listed files, protected files, tests, proof, review and the full lane work as for any other ticket. Run `node --test test/undo.test.mjs test/merge.test.mjs` to exercise both hand merges and factory merges.

Run `node factory/cli.mjs next` after creating tickets and after each agent reports. Expect the same JSON as `brief` for every available role, both full-lane checks together, and exact lead commands. Waiting lines explain file conflicts, builder limits and decisions. Active roles show the agent and elapsed minutes. A factory park preserves the other running check after unpark. During a night shift, only queued tickets get new builder slots. After the night deadline, expect a reminder to run `report`. Only new builder handoffs pause for up to two hours. Use `next --all` to include replacement handoffs after a worker stops. Run `node --test test/next.test.mjs` to exercise this loop.

Set `difficulty` in the draft to `small`, `normal` (the default) or `hard`. Run `new` without a builder. It prints its choice and why, then `brief` uses the saved choice. Expect Claude for hard work and Codex for normal work even at high risk. Small jobs go to Codex in the full lane. In the fast lane, the default, Codex and Antigravity share them by least recent work. Pending assignments count alongside submissions. Three small fast-lane tickets planned together in a new project go to Codex, Antigravity and Codex.

Try `builder: claude` on a normal draft. Creation fails until you add a reason such as `builder_why: Codex reached its usage limit`. The reason appears in the handoff. After submission, `brief T-001 --agent` followed by the builder’s name must refuse a self-check. Run `node --test test/routing.test.mjs` to exercise these cases.

After a builder takes a ticket, run `node factory/cli.mjs status`. Once the current builder has worked longer than `lookInAfterMinutes` (60 by default), the row reads, for example, `started 61 min ago, worth a look`. A sent-back ticket also keeps its reason.

`worth a look` asks the lead to check the builder's thread. It sets no deadline and triggers no automatic cancellation. Progress means the builder keeps going. The lead cancels and parks only after two looks at least `lookInAfterMinutes` apart show nothing new.

After the check, run `node factory/cli.mjs finish T-001`, then `node factory/cli.mjs status`. On GitHub, `finish` marks the pull request ready for review. If the branch is behind main, run the command shown by `status`, for example `node factory/cli.mjs update T-001`. Then run `status` again. When it shows `node factory/cli.mjs merge T-001`, run that in the main folder, then `git pull --ff-only`.

Builders can work on four tickets at once (`limits.parallel`). Tickets whose `touch` lists could match the same file run one after the other. Run `node --test test/parallel.test.mjs` to check both.

**Time.** The last line for each ticket in `status` reads, for example, `building 12 min, checking 4 min`. `report` uses the same sums.

**Closing.** Run `node factory/cli.mjs close T-001 --why "not needed"`. The ticket leaves `status` and `next`, tickets waiting for its files can start, and `take` refuses it. Its branch stays on GitHub. `unpark T-001 --rex-said "..."` brings it back.

**Size.** The line limit is 1500 unless the project's `limits.lines` or the ticket's `lines` says otherwise. A change over it still passes. `check`, `submit`, `status` and the pull request show, for example, `Warning: 1612 changed lines, the limit is 1500.`

**A file the ticket forgot.** The builder changes it and records the exact path and a reason in a commit on the branch:

```sh
git commit --allow-empty -m "Add a file" --trailer 'Factory-Adds: src/main.mjs because the default name lives there'
```

`submit` and `gate` then accept the file, and the checker's `brief` and the pull request show the path and the reason. The newest reason for a path counts, also when one commit has two, and changing it cancels older proof. Every reason recorded that way in the branch is checked for secrets and home folders, not only the one that counts, because `submit` publishes them all. A newer commit doesn't clear a refused one. The refusal prints the `git reset --soft` command that takes it out. Folders and wildcards don't work. The line must be in the commit message's last paragraph, where `--trailer` puts it. Without a reason, `[scope]` refuses the file and prints this command. A reason never covers `tickets/`, `proof/` or a protected file in a ticket without `gates: yes`. If another open ticket lists the file or added it first, `check` and `submit` refuse and name that ticket. Parked and closed tickets don't count. After a successful `submit`, a later ticket that lists the file waits for this one. An added file that matches `fullLane` puts the ticket in the full lane. Run `node --test test/loosened-rules.test.mjs`.

**Lanes.** `status` ends each ticket's first line with `(fast lane)` or, for example, `(full lane, risk: high)`. `brief` shows the lane too. Fast is the default and needs one checker. A full ticket needs a verifier and a reviewer. A ticket is full only with `risk: high`, `gates: yes`, a header line that is repeated, misspelled or can't be read, or a listed or changed file whose path matches `fullLane` in `factory.config.json` on main.

`fullLane` holds one search pattern per topic, for file paths only, and capital letters don't matter. For example, `"payments": "src/billing/"`. It is empty until a project adds one. `selfcheck` names a pattern that can't be used, and until it is fixed every ticket is full.

Use `node --test test/github-green.test.mjs test/update-branch.test.mjs` to exercise these outcomes offline.

**What proves it works.**

- With no open tickets and the factory running, `status` prints `To start one, open a Claude thread in this project and describe the change you want.` after `No open tickets.`. While stopped, it shows the stop reason and merged count without suggesting a new ticket.
- `new` prints `Created T-001` and a branch called `factory/T-001`.
- `status` shows the ticket as `to build` with `next: builder`.
- A ticket that shares files with one already under way, or with a lower numbered one nobody has started, shows `next: waiting` in `status`, `brief` and `night`, and names it. Once that one is merged or parked, it shows `next: builder` again.
- A builder's `take` is refused with `T-002 waits for T-001` whenever `status` shows it waiting for the files of T-001, and a fifth builder with the names of the four at work. When two builders run `take` at the same moment, the second is judged after the first has its claim, so both rules still hold. If its setup fails, `take` claims nothing, and a fresh builder can take the ticket.
- After `submit`, a fast ticket shows `next: checker` and a full one `next: verifier`. `take --as checker` is refused for a full ticket.
- If two agents built a full-lane ticket, both `next` and `brief` say to park it because the second check needs another independent agent.
- When an agent is next, `brief` prints JSON with `role`, `agent`, `lane`, `isolation`, `target` and `task`.
- When Rex is next, `brief` exits successfully and prints the ticket state, `Next step: rex` and the same detail as `status`. A parked ticket shows why it was parked.
- A finished branch behind main shows `next: lead` with the update command. If a current branch awaits GitHub or its merge, the others show `next: waiting` and name that ticket. Otherwise the lowest numbered branch needing an update goes first.
- A conflict leaves the branch unchanged. Both `status` and the builder handoff from `brief` name the conflicting files when Git lists them. Once a builder takes the ticket, `status` and `night` show elapsed time alongside the conflict and add `worth a look` past `lookInAfterMinutes`. After a clean update, GitHub checks run again. If the code fingerprint changed, `status` shows `next: checker` or `next: verifier` for new proof.
- While a required check is missing or running, `status` shows `next: github`. Both `finish` and `brief` exit successfully and name the pending checks with the pull request link.
- A failed check gives `next: lead` and a message like `GitHub checks failed: proof (failure).` The command `finish` exits 1. Cancelled and skipped checks also block merging.
- Only the latest runs of `checks` and `proof` by GitHub Actions on the current commit count. When the branch contains main and both succeed after `finish`, the proven ticket shows `next: lead`, the exact `merge` command and the link. Until then, `report` lists it under “Not finished”. Projects outside GitHub still show `ready to merge` after `finish`.
- `merge` prints `T-001 was merged into main` and two tags under `restore/T-001/`, one for main just before the merge and one for the ticket branch. In every other case it exits 1 and says why. Main always means the branch called `main` on GitHub, even if the project has another default branch or this folder's Git settings leave `main` out. Anything local that hides GitHub's copy, such as a branch or tag called `origin/main`, makes `merge` and `status` refuse until it is renamed or removed. If something else landed on main at the same moment, it says so and exits 1. Run `node --test test/merge.test.mjs` to check all of this offline.
- A draft that says "looks better" under Done when is refused with `can't be checked`.

**Traps.** `submit` succeeding means the checks passed. It does not mean the work is proven.
