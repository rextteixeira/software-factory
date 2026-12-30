# Software Factory

Claude, Codex and Antigravity build and check each other's work. You decide what gets built. The factory merges only what's proven, and saves a restore point on GitHub first, so you can always go back.

```text
You describe it → Claude writes a ticket → an agent builds it → another agent uses the app and reads the code, once
                                                           → Claude merges
```

Claude builds hard changes. Codex handles well-defined work and shares quick fast-lane jobs with Antigravity. The least recent builder wins a tie. Run `node factory/cli.mjs report` to see the split, send-backs and minutes spent building, checking and waiting per ticket. The lead runs `node factory/cli.mjs next` for all current handoffs and commands.

One check is normal. Risky work takes the full lane: one agent uses the app and records proof, and a different one reviews the code. That means tickets Claude marks `risk: high` for payments, sign-in, secrets or deleting and overwriting your data, changes to the factory's own rules, and any file paths a project lists. `status` shows the lane, why, and the minutes spent building and checking. When work is sent back, the next check covers only the fix.

## A normal day

1. **Open this project in T3 Code and start a Claude thread.**
2. **Say what you want.** For example: *"Use the factory. When I run status with no tickets, tell me how to start one."*
3. **Check the goal.** Claude shows you what "done" means. One yes covers every ticket under that goal. Related changes go to one builder as one ticket.
4. **Wait.** Claude hands the work to the other agents, each in its own copy of the code. Up to four tickets are built at once, as long as they don't change the same files.
5. **Hear what was merged.** Claude merges one ticket at a time and tells you what changed. If something looks wrong, tell Claude what.

Good to know:

- *"Undo T-014"* starts a new ticket with proof and review. It keeps later edits and stops on conflicts. It cannot recall sent messages or undo writes to a live database.
- *"What's going on?"* gets you the status.
- *"What did reviewers leave for later?"* lists small problems that weren't worth holding a ticket up.
- *"Drop T-014"* closes a ticket you no longer want. Its branch stays, so you can bring it back.
- *"Stop the factory"* blocks new work.
- When you correct an agent, say *"record that as a mistake"*. If it happens twice, ask for *"gardening"* and it becomes a check.

Rules that bend when a real app needs it:

- A big change gets a warning, not a refusal. You see it in `status` and on the pull request.
- If a ticket forgot a file, the builder adds it with a reason. The checker and the pull request show both.
- Comments and timers are fine.
- Your own notes in `AGENTS.md` and `CLAUDE.md` are ordinary files. Only the factory's part of them is protected.

Small typo or a question? Just ask Claude. The factory is for changes you want to keep.

## A night run

It stays locked until two tickets have been proven and merged while you watched.

1. In the evening, tell Claude: *"Let's plan a night shift."* Aim for two or three small tickets with a clear finish. Five is the limit.
2. Plug in the Mac, and keep it awake: run `caffeinate -is` in a terminal, or change the sleep setting. A closed lid still puts it to sleep.
3. Say *"Start the night shift."*
4. In the morning, ask for *"the report"*. Answer the parked questions first.

Good night work: a bug you can reproduce, missing tests, a small tidy-up, deleting dead code. Keep for daytime: design choices, sign-in, payments, deleting data.

Proven tickets merge while you sleep, each with its own restore point. New work stops at 06:30, or when a plan runs out.

## Add it to another project

Ask Claude in this project: *"Install the factory in ~/Projects/my-app."* It creates a branch there and changes nothing else until you've looked at it. Once that's merged, Claude gives you two links to add the GitHub checks. You press **Commit changes** on each, because no agent is allowed to touch those files.

Ask the same way to update a project. The update keeps its settings and its own GitHub check files, raises the old line limit of 400 to 1500, and removes the old rules against comments and timers unless the project edited them.

GitHub only blocks unproven merges on public repos, or private ones with GitHub Pro. Without that, `merge` still refuses unproven work, but nothing on GitHub stops an agent that goes around it on purpose.

## When something is stuck

| You see | It means | Do this |
| --- | --- | --- |
| `parked` | An agent stopped and needs a decision | Answer the question, and Claude reopens it |
| `sent back` | Whoever checked it found a real problem | Nothing, the builder gets another go |
| `needs review` after the branch was updated | Main changed the same file | Nothing, it gets checked again |
| `STOPPED` | You or an agent hit the stop switch | Tell Claude to start again |

Every command: `node factory/cli.mjs`. Why it works this way, and what it can't do: [docs/design.md](docs/design.md).
