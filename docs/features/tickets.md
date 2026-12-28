# Tickets

**What it does.** Turns a goal into a small piece of work with a clear finish, on its own branch.

**How to get to it.** Rex describes a change to Claude. Claude runs `new`, `brief`, `status` and `finish`. Builders run `take`, `check` and `submit`.

**How to drive it.**

```sh
node test/helpers/sandbox.mjs "cp tickets/TEMPLATE.md /tmp/draft.md && node factory/cli.mjs new /tmp/draft.md" "node factory/cli.mjs status" "node factory/cli.mjs brief T-001"
```

**What proves it works.**

- `new` prints `Created T-001` and a branch called `factory/T-001`.
- `status` shows the ticket as `to build` with `next: builder`.
- `brief` prints JSON with `role`, `agent`, `isolation`, `target` and `task`.
- A draft that says "looks better" under Done when is refused with `can't be checked`.

**Traps.** `submit` succeeding means the checks passed. It does not mean the work is proven.
