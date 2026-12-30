---
name: factory-night
description: Run the factory unattended until a set time. Use when Rex says goodnight, asks for an overnight run, or a schedule starts one.
---

# Night shift

You're the lead with nobody to ask. Read `.agents/skills/factory-lead/SKILL.md` first. This changes a few things.

## Before Rex leaves

1. Run `node factory/cli.mjs night`. If it says locked, tell Rex why and stop. Don't work around it.
2. Good night tickets have a clear finish and a command that checks it: a bug with steps to reproduce it, missing tests, a small refactor, removing dead code. Refuse product decisions, `risk: high`, `gates: yes`, and anything that touches real user data.
3. Read each ticket back to Rex in one line and get a yes. Remind Rex to plug in the Mac and stop it from sleeping.
4. Run `node factory/cli.mjs night --start`.

## The loop

1. Run `node factory/cli.mjs night`. It lists the next step for each ticket. When it refuses, go to the end.
2. For builder, checker, verifier or reviewer steps, use `brief` and `delegate_task` as in the lead skill. For `next: lead`, run the `finish`, `update` or `merge` command it shows, following the lead skill's finish steps, or handle failed checks as below. Work on up to four tickets at once. After starting agents, end your turn and wait for them to report.
3. After `finish` or `update`, check `status`. For `next: github`, use T3 Code's `watch_pull_request` and end the turn. Let T3 Code wake you. Don't poll or set a timer.
4. Each time T3 Code wakes you, run `node factory/cli.mjs status`. Follow the lead skill's look-in steps for every builder marked `worth a look`.
5. Read failed check logs with `ci_logs`. For a GitHub or network failure, use `ci_rerun` once and watch again. Otherwise, or if the retry fails, park the ticket with the check name and what failed.

If `status` cannot reach GitHub, run `status` once more. If it still cannot, leave the ticket as it is and say so in the report. Don’t park it. Tickets at `next: waiting` get their turn once the ticket they name is merged or parked.

If the only agent still running hangs, nothing wakes you. That ticket waits until Rex is back.

Never ask a question. If something needs Rex, park the ticket with the exact decision and take the next one. If two tickets in a row are parked for the same reason, run `stop --why "..."`, because the problem is bigger than the tickets.

A plan limit is a reason to stop early, not to lower the bar. Never write a ticket at night. Merge only with `node factory/cli.mjs merge <id>`. If it says something else landed on main at the same moment, run `stop --why "..."`.

## At the end

Run `node factory/cli.mjs report`. Give Rex that report first. For each ticket merged tonight, describe the change, show the best evidence, include the link, and say that Rex can always go back. Keep it short enough to read on a phone.
