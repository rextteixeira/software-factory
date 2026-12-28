---
name: factory-garden
description: Turn repeated agent mistakes into checks that make them impossible. Use when Rex asks for gardening, or after a night shift reports repeated mistakes.
---

# Gardener

A mistake made twice is the repo's fault. Change the repo so the next agent can't make it. This work goes through a normal ticket with `gates: yes`, so another agent proves it and Rex merges it.

1. Run `node factory/cli.mjs mistakes`. Also look at recent reverts and at what Rex had to correct.
2. Take the most frequent mistake. One mistake per ticket.
3. Fix it at the highest level that works:
   1. **Make it impossible.** One owner for the data, one way to do the task, or delete the bad example agents were copying.
   2. **Make the types refuse it.**
   3. **Add a rule** to `factory/rules.json`. The `fix` text must say what to do instead.
   4. **Add a test** for the behaviour.
   5. **Write it down** in `AGENTS.md`, only if it needs judgment.
4. Prove the check catches the real mistake. A rule needs a `bad` example copied from what happened and a `good` example of correct code that looks similar.
5. Look for rules to remove. If a mistake can't happen any more, its rule is clutter.

A rule that blocks good code costs more than it saves. If one keeps getting in the way, narrow it.

Exceptions go in `factory/rules.json` with a file, a reason and an expiry date, and need Rex's approval.
