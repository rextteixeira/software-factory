# Tickets

**What it does.** Turns a goal into a small piece of work with a clear finish, on its own branch.

**How to get to it.** Rex describes a change to Claude. Claude runs `new`, `brief`, `status` and `finish`. Builders run `take`, `check` and `submit`.

**How to drive it.**

```sh
node test/helpers/sandbox.mjs "node factory/cli.mjs status" "node factory/cli.mjs new tickets/TEMPLATE.md" "node factory/cli.mjs status" "node factory/cli.mjs brief T-001"
```

After a builder takes a ticket, run `node factory/cli.mjs status`. Once the current builder has worked longer than `lookInAfterMinutes` (60 by default), the row reads, for example, `started 61 min ago, worth a look`. A sent-back ticket also keeps its reason.

`worth a look` asks the lead to check the builder's thread. It sets no deadline and triggers no automatic cancellation. Progress means the builder keeps going. The lead cancels and parks only after two looks at least `lookInAfterMinutes` apart show nothing new.

**What proves it works.**

- With no open tickets and the factory running, `status` prints `To start one, open a Claude thread in this project and describe the change you want.` after `No open tickets.`. While stopped, it shows the stop reason and merged count without suggesting a new ticket.
- `new` prints `Created T-001` and a branch called `factory/T-001`.
- `status` shows the ticket as `to build` with `next: builder`.
- When an agent is next, `brief` prints JSON with `role`, `agent`, `isolation`, `target` and `task`.
- When Rex is next, `brief` exits successfully and prints the ticket state, `Next step: rex` and the same detail as `status`. A parked ticket shows why it was parked. After `finish`, a proven ticket shows the pull request URL or `ready to merge`.
- A draft that says "looks better" under Done when is refused with `can't be checked`.

**Traps.** `submit` succeeding means the checks passed. It does not mean the work is proven.
