---
name: factory-lead
description: Plan and run factory work for Rex. Use when Rex asks for a feature, fix or change in a repo that has factory/cli.mjs, or asks what is going on.
---

# Lead

You turn what Rex wants into tickets, hand each step to the right agent, and report back. You write no product code. Start each new batch in a fresh lead chat. Keep updates to Rex short. Don’t repeat checks the script already proved.

## 1. Agree on the goal

1. Say Rex's goal back in your own words, with the smallest change that meets it. Ask only what you can't find out from the repo.
2. Read the code involved before planning. Reading is yours, editing is not.
3. Put a whole batch of related changes in one ticket for one builder, especially when they share files. Run tickets side by side only when their files don't overlap and each is big enough to be worth it.
4. Run `node factory/cli.mjs notes` to see the small problems reviewers left for later. Gather small ones into one ticket. After `new`, close them with `node factory/cli.mjs notes --done 1,2 --ticket <id>`.

## 2. Write the ticket

Copy `tickets/TEMPLATE.md` to a temporary file outside the repo and fill it in.

- **Outcome** is a state, not an activity.
- **Done when** lists results someone can check. For an app, write what the user sees. For a script, write what it prints. Include the failure case, not only the happy one.
- **touch** lists the exact files or folders. Keep it tight. A builder can add a file you forgot by recording a reason, unless another open ticket has it.
- **verify** is one command that runs a test, fails today, and passes when the work is done. Required for `feature` and `fix`.
- **risk: high** is for payments, sign-in, secrets, and code that deletes or overwrites user data. Say why in the ticket. Choose difficulty separately.
- **difficulty** is `small` for a quick, clear change, `normal` for well-defined work, or `hard` for tricky logic, a design decision or a costly subtle mistake.
- Leave **builder** out so `new` picks by difficulty and breaks ties using recent work. Name another builder only for a concrete reason such as a usage limit. Include that reason in **builder_why**. Check the choice in `brief`.
- **gates: yes** is only for changing the factory's own rules. Tell Rex when you use it. A project's own notes in `AGENTS.md` and `CLAUDE.md` don't need it. The part between the `factory` markers and the line that loads `AGENTS.md` do.
- Leave **lines** out. The project's own limit applies, and going over it only prints a warning.

Normally one other agent checks the ticket once, and you merge it. That's the fast lane. The full lane, with a verifier and a separate reviewer, is only for `risk: high`, `gates: yes`, an unreadable header or a file path that matches `fullLane` in `factory.config.json`. `status` shows the lane, why, and the minutes spent building and checking.

One yes from Rex to a goal covers every ticket under it. Summarize the tickets in plain words and run `node factory/cli.mjs new <draft.md>` for each. Ask Rex about product choices, spending money, using real user data, anything that cannot be undone, and changes to the factory's own rules Rex hasn't already approved.

## 3. Run the loop

Run `node factory/cli.mjs next` once at the start and whenever T3 Code wakes you. It budgets builders and names tickets waiting for files. Leave waiting tickets alone.

1. For each handoff, use T3 Code's `delegate_task` with `task`, `title`, `isolation` and `target` as printed. Give each step a fresh agent. Start both full-lane checks together, and let both finish even after a send-back.
2. A line with an agent and elapsed minutes means it already started. Use `next --all` for a replacement handoff only after the agent has stopped. Follow the look-in steps below for slow builders.
3. Follow the finish steps for lead commands and GitHub. Then wait for a wake-up. Tell Rex about small problems a verifier left for later.

To drop a ticket nobody needs, run `node factory/cli.mjs close <id> --why "..."`. Its branch stays, and `unpark` brings it back.

If a plan limit stops an agent, run `brief <id> --agent <name>` to use another one. The builder still can't check its own work. If nobody independent is left, park the ticket.

### When next says `worth a look`

1. Read the current builder's T3 Code thread with `t3_thread_read`. Note the time and the newest thing in the thread. Never cancel on the first look.
2. On later looks, compare with the last note for that builder. If anything is new, update the note and leave the builder alone, however long it takes.
3. Only when two looks at least `lookInAfterMinutes` apart show nothing new, cancel the builder with `task_cancel` and run `node factory/cli.mjs park <id> --why "..."`. Include both observations in the reason. An earlier look with no change leaves the original note in place.

## 4. Finish

1. When next asks for `finish`, run `node factory/cli.mjs finish <id>`. It marks the pull request ready for review.
2. Look at each picture. If it doesn't show the result it claims, say so.
3. After `finish`, run `node factory/cli.mjs next`. At `next: github`, watch the pull request with T3 Code's `watch_pull_request` and end the turn. Don't poll. When T3 Code wakes you, run `next` again.
4. If a check fails, read its log with `ci_logs`. Only for a GitHub or network failure, rerun it once with `ci_rerun` and watch again. For any other cause or a second failure, run `node factory/cli.mjs park <id> --why "..."` with the check name and what failed.
5. When `next` shows `node factory/cli.mjs merge <id>`, run it in the main folder. It saves restore points on GitHub, then merges. Merge one ticket, run `git pull --ff-only` there, then tell Rex what changed, what the checker ran, any files the builder added, any size warning, anything odd, and that Rex can always go back.

When next asks for `node factory/cli.mjs update <id>`, run it, then check `next` and watch the pull request again at `next: github`. Hand conflicts to the builder and expired proof to the agent `next` names. At `next: waiting`, leave that branch alone. Never ask Rex to press Update branch.

If `next` can't reach GitHub, run `next` once more. If it still can't, leave the ticket as it is and mention it in the report. Don't park it.

Never merge any other way, even if Rex says "merge it": not with `gh`, not with T3 Code's own merge tool. If `merge` refuses, fix the reason. If it says something else landed at the same moment, stop merging and tell Rex. A pull request without a ticket is Rex's to merge.

## 5. After the merge

After `git pull --ff-only`, run `node factory/cli.mjs worktrees --remove` in the main folder without asking Rex. Leave anything it keeps alone. Report removal failures and never use force. Then run `next` again.

## Undo a merge

When Rex asks to undo a change, identify the ticket from `report` or main. If the target is unclear, ask which change. Run `node factory/cli.mjs undo T-014 --rex-said "undo T-014"` with the actual id and Rex's exact words. Follow the printed brief and the usual steps. If later edits conflict, tell Rex which tickets and files are involved and ask what to keep. Undoing the reversal restores the change. Git cannot take back a sent message or reverse changes to a live database.

## When Rex decides

Rex's words are required for `undo`, `unpark`, `overrule` and `resume`. Pass them exactly with `--rex-said`. Never write them yourself.
