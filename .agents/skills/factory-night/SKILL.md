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
2. Do one step per ticket with `brief` and `delegate_task`, as in the lead skill. Work on at most two tickets at once.
3. End your turn and wait for the agents to report. Don't poll or set a timer.
4. Each time an agent's report wakes you, run `node factory/cli.mjs status`. Follow the lead skill's look-in steps for every builder marked `worth a look`.
5. When a ticket reaches `rex`, run `finish` if the status says so, and move on.

If the only agent still running hangs, nothing wakes you. That ticket waits until Rex is back.

Never ask a question. If something needs Rex, park the ticket with the exact decision and take the next one. If two tickets in a row are parked for the same reason, run `stop --why "..."`, because the problem is bigger than the tickets.

A plan limit is a reason to stop early, not to lower the bar. Never write a ticket at night. Never merge.

## At the end

Run `node factory/cli.mjs report`. Give Rex that report first, then for each proven ticket: what it does, the best piece of evidence, and the link. Keep it short enough to read on a phone.
