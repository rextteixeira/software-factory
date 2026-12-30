# Feature map

What Rex and their agents can do with the factory, and what proves each part works. Agents read this to decide what to try. Keep one page per area, listed here.

- [Tickets](tickets.md): write one, hand it over, see where it stands
- [Proof](proof.md): the one check, the full lane, sending work back
- [Control](control.md): stop, park, close, night shift, report, install

## Trying things safely

Run commands in a throwaway project with its own stand-in for GitHub:

```sh
node test/helpers/sandbox.mjs "node factory/cli.mjs status" "node factory/cli.mjs night"
```

Each argument is one shell command, run in order in the same project. The project is deleted at the end.

## Shape of a page

1. **What it does**, from the user's side.
2. **How to get to it:** every way a user can reach it.
3. **How to drive it:** the exact commands or clicks.
4. **What proves it works:** the state you can see at the end, including the failure cases.
5. **Traps:** what looks like success but isn't.
