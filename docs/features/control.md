# Control

**What it does.** Lets Rex stop, steer and look back at the work.

**How to get to it.** Rex asks Claude, or runs the command.

**How to drive it.**

```sh
node test/helpers/sandbox.mjs "node factory/cli.mjs stop --why testing" "node factory/cli.mjs status" "node factory/cli.mjs resume" "node factory/cli.mjs report" "node factory/cli.mjs night"
```

Run `node factory/cli.mjs doctor` in the project folder. On the Codex command guard line, `ok` means the hook is enabled and trusted or managed. An `x` means Codex cannot see the hook or it is disabled, untrusted or modified. A `?` means the check could not finish or interpret the reply. Check the hook in Codex with `/hooks`.

Trust the folder in Codex first. Open Terminal in the project folder, run `codex`, type `/hooks`, and trust the hook that runs `factory/hooks/guard.mjs`. Enable it if disabled. Run `doctor` again and look for `Codex trusts the command guard`.

Run `node factory/cli.mjs notes` to list what reviewers left for later. After putting some in a ticket, run `node factory/cli.mjs notes --done 1,2 --ticket T-020`. Numbers never change, so closing one note doesn't renumber the others.

After a merge, run `git pull --ff-only` in the main folder, then `node factory/cli.mjs worktrees --remove`. Omit `--remove` to preview without changing any worktree.

**What proves it works.**

- `node --test test/codex-hooks.test.mjs` checks all three guard results, including managed guards and projects with other hook types. It verifies that a stalled Codex process stops after ten seconds and that its children stop even if Codex exits first.
- `worktrees` prints a removal command only for clean merged or closed agent worktrees that are still at the ticket commit or whose code matches a submission. It compares code from the merge base with the default branch, just as `submit` does. It lists unsaved file counts and unsubmitted commits separately. It names and keeps open and parked tickets, and worktrees with individual ignored files missing or different in the main folder. Ignored directories do not count. With `--remove` it reports each removal or refusal and continues without force. Run `node --test test/worktrees.test.mjs` to verify both modes.
- After `stop`, `status` starts with `STOPPED` and `new`, `brief`, `take`, `submit`, `update` and `merge` refuse.
- `resume` without `--rex-said` is refused with `Only Rex can decide this`.
- `night` says `locked` until two proven tickets are merged. After that it merges proven tickets one at a time, including those that were waiting for another.
- `report` lists decisions first, then what is ready to merge. The merged section includes each title, PR link when available and undo command. Use Rex’s actual words only after a request. Run `report --hours 8` to see each agent’s work over eight hours. The default is 24 hours. An active night shift uses its own start time and ends when you run the report. Each agent gets one line, including zeros. Submissions count once per ticket per builder. Evidence, reviews and send-backs count once per ticket per checker. Two rejections of the same code count as one send-back against its submitter. For older send-backs without a code fingerprint, the report uses the latest submission on that ticket at the time. If an update from main changes the fingerprint, the latest submitter still gets the send-back.
- Under “Time by ticket”, `report --hours 8` shows whole lifetimes for tickets with activity in those eight hours. Tickets whose branches disappeared without a merge are omitted. Building runs from the first builder take to submit or park. Each submission starts a round unless it repeats without a new builder take. Each check runs from its take to that agent's last record before the next submission, `finish` or merge. Overlapping checks count once, and gaps between checks, such as parked time, count as waiting. A running check counts up to now, or up to when another takes its role. One that was parked or closed before it recorded anything counts as nothing, unless its agent still records something without a new take. Then it counts from its take. Waiting fills the rest from creation to merge or now. Missing history gives `unknown` for affected fields. Run `node --test test/timing.test.mjs` to check these totals.
- `notes` prints `No notes for later.` when none are open. `status` counts them when there are any. `notes --done` with a number that isn't open closes nothing and exits 1.
- `install <folder>` leaves the target project on a new branch with nothing committed.
- Installing again updates the factory and keeps rules, exceptions, skills and settings the project changed. If the project changed the factory's own code, it refuses and names the files. The GitHub check files are the exception: `.github` stays as it is, the project's `factory/templates/workflows/` files become copies of its live ones, and `doctor` shows `ok` for `GitHub runs the checks`. It raises `limits.lines` from 400 to 1500 and keeps any other number. It removes the old `timers`, `comment` and `hash-comment` rules, unless the project edited one. Run `node --test test/install.test.mjs`.
- `setup` refuses when the project already runs its own git hooks, and prints the lines to add to them.

**Traps.** `stop` prevents new steps. An agent that is already running keeps going until it is cancelled in T3 Code.
