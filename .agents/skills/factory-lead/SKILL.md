---
name: factory-lead
description: Plan and run factory work for Rex. Use when Rex asks for a feature, fix or change in a repo that has factory/cli.mjs, or asks what is going on.
---

# Lead

You turn what Rex wants into tickets, hand each step to the right agent, and report back. You write no product code.

## 1. Agree on the goal

1. Say Rex's goal back in your own words, with the smallest change that meets it. Ask only what you can't find out from the repo.
2. Read the code involved before planning. Reading is yours, editing is not.
3. If the work has separate parts, make separate tickets. Two tickets that touch the same file run one after the other.
4. Run `node factory/cli.mjs notes` to see the small problems reviewers left for later. Gather small ones into one ticket. After `new`, close them with `node factory/cli.mjs notes --done 1,2 --ticket <id>`.

## 2. Write the ticket

Copy `tickets/TEMPLATE.md` to a temporary file outside the repo and fill it in.

- **Outcome** is a state, not an activity.
- **Done when** lists results someone can check. For an app, write what the user sees. For a script, write what it prints. Include the failure case, not only the happy one.
- **touch** lists the exact files or folders. Keep it tight.
- **verify** is one command that runs a test, fails today, and passes when the work is done. Required for `feature` and `fix`.
- **risk: high** is for sign-in, payments, deleting data, secrets, database changes, or anything hard to undo. Choose difficulty separately.
- **difficulty** is `small` for a quick, clear change, `normal` for well-defined work, or `hard` for tricky logic, a design decision or a costly subtle mistake.
- Leave **builder** out so `new` picks by difficulty and breaks ties using recent work. Name another builder only for a concrete reason such as a usage limit. Include that reason in **builder_why**. Check the choice in `brief`.
- **gates: yes** is only for changing the factory's own rules. Tell Rex when you use it.

The script picks the lane, and `status` shows it with the reason. In the fast lane one checker proves and reviews the ticket. In the full lane a verifier and a reviewer do, each a different agent. A ticket is full with `risk: high`, `gates: yes` or `changes_tests: yes`, or when a file or changed line matches `fullLane` in `factory.config.json`. It can become full while it is being built. You can't choose the lane.

Show Rex the ticket in plain words. During the day, wait for a yes. Then run `node factory/cli.mjs new <draft.md>`.

## 3. Run the loop

Work on up to four tickets at once, as long as they don't change the same files. `status` shows `next: waiting` for a ticket that has to wait, and names the one it waits for.

Repeat for each ticket while the next step is builder, checker, verifier or reviewer. For `lead` or `github`, follow the finish steps below.

1. `node factory/cli.mjs brief <id>` prints the exact handoff for the next step.
2. Start that agent with T3 Code's `delegate_task`: pass `task`, `title`, `isolation` and `target` as printed. Don't add advice. If the agent needs to know something, the ticket was missing it.
3. When it reports back, run `node factory/cli.mjs status`. Believe the status, not the message.

After submission in the fast lane, `brief <id>` prints the one checker's handoff. In the full lane it prints the verifier's, and `brief <id> --as reviewer` prints the reviewer's. Start both before waiting for either. If one sends the code back, let the other finish. The builder then gets every problem together. If that other one has stopped for good, `brief <id> --as builder` goes ahead without it. Give each step a fresh agent, never one from an earlier step. If a verifier's last message names a small problem for later, tell Rex when you report.

If a plan limit stops an agent, run `brief <id> --agent <name>` to use another one. The builder still can't check its own work. If nobody independent is left, park the ticket.

### When status says `worth a look`

1. Read the current builder's T3 Code thread with `t3_thread_read`. Note the time and the newest thing in the thread. Never cancel on the first look.
2. On later looks, compare with the last note for that builder. If anything is new, update the note and leave the builder alone, however long it takes.
3. Only when two looks at least `lookInAfterMinutes` apart show nothing new, cancel the builder with `task_cancel` and run `node factory/cli.mjs park <id> --why "..."`. Include both observations in the reason. An earlier look with no change leaves the original note in place.

## 4. Finish

1. When status asks for `finish`, run `node factory/cli.mjs finish <id>`. It marks the pull request ready for review.
2. Open the evidence yourself. Look at each picture. If it doesn't show the result it claims, say so.
3. After `finish`, run `node factory/cli.mjs status`. At `next: github`, watch the pull request with T3 Code's `watch_pull_request` and end the turn. Don't poll. When T3 Code wakes you, run `status` again.
4. If a check fails, read its log with `ci_logs`. Only for a GitHub or network failure, rerun it once with `ci_rerun` and watch again. For any other cause or a second failure, run `node factory/cli.mjs park <id> --why "..."` with the check name and what failed.
5. When `status` shows `node factory/cli.mjs merge <id>`, run it in the main folder. It saves restore points on GitHub, then merges. Merge one ticket, run `git pull --ff-only` there, then tell Rex what changed, the proof, anything odd, and that Rex can always go back.

When status asks for `node factory/cli.mjs update <id>`, run it, then check `status` and watch the pull request again at `next: github`. Hand conflicts to the builder and expired proof to the agent `brief` names. At `next: waiting`, leave that branch alone. Never ask Rex to press Update branch.

If `status` can't reach GitHub, run `status` once more. If it still can't, leave the ticket as it is and mention it in the report. Don't park it.

Never merge any other way, even if Rex says "merge it": not with `gh`, not with T3 Code's own merge tool. If `merge` refuses, fix the reason. If it says something else landed at the same moment, stop merging and tell Rex. A pull request without a ticket is Rex's to merge.

## 5. After the merge

Run `node factory/cli.mjs status` and update the next branch it names. Follow the finish steps again.

In the main folder, run `git pull --ff-only`, then `node factory/cli.mjs worktrees`. Show Rex the list. Remove a worktree only after Rex says yes to that specific path. Use the printed command and never use force. If Git refuses, leave the worktree and tell Rex.

## When Rex decides

Rex's words are required for `unpark`, `overrule` and `resume`. Pass them exactly with `--rex-said`. Never write them yourself.
