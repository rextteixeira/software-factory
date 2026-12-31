# Proof

**What it does.** Records who checked the code, what they ran and what happened, tied to that exact code.

**How to get to it.** In the fast lane, which is the default, one checker runs `review`. That is all `gate` asks for. `evidence` is optional there, for a picture that tests can't replace. In the full lane a verifier runs `evidence` and a different agent runs `review`. Any of them can run `bounce`. GitHub runs `gate` and `ci-checks` on every pull request.

**How to drive it.** `node --test test/cheating.test.mjs` walks the whole path with stand-in agents.

**After a send-back.** The builder submits again. `brief` for the checker names the same agent if that agent built no part of it, lists what was sent back and prints one `git diff` command. Run it in the checker's worktree. It shows what changed since that look, without proof files, and includes anything merged in from main. The new code needs a new review.

**Leaving notes for later.** The reviewer adds `--later "small problem"` to `review`, once per note. The approval counts as usual. `finish`, `report` and the pull request show the notes, and `notes` lists them. Run `node --test test/notes.test.mjs`.

**Checking ticket scope.** Run `node factory/cli.mjs new draft.md`. Before creating a branch, it names and refuses entries under `touch` reserved for the factory (`tickets/` and `proof/`, except for the template below). Protected files and folders need `gates: yes`. A wildcard such as `**/*.md` can still include ordinary files. The gate checks each actual edit independently. Run `node --test test/touch.test.mjs` to check draft refusals.

**Editing a project's notes.** A ticket without `gates: yes` may list and change `AGENTS.md` and `CLAUDE.md`. Only the factory's part is protected: everything from `factory:start` to `factory:end`, and in `CLAUDE.md` also the line that loads `@AGENTS.md`. The gate prints `[protected]` when that part is changed, moved, repeated, removed, added or hidden inside a code block or HTML comment, and when either file is deleted or is a link before or after the change. Moving a line of your notes from one side of the part to the other counts as moving it. The factory doesn't read Markdown fully. When notes added above the part could hide it, it refuses. Safe notes above are plain text and closed code blocks indented by at most three spaces, with an empty line before the part. Notes below it are free. Notes may quote `@AGENTS.md` in backticks that open and close on the same line, or in a closed code block indented by at most three spaces. Any other new mention of it in `CLAUDE.md` counts as repeating the part, even in an HTML comment. A project that names these files in its own `protected` list keeps them fully protected. `undo` asks for `gates: yes` only when it would touch the factory's part. Run `node --test test/loosened-rules.test.mjs`.

**Editing the ticket template.** Set `gates: yes` and list `tickets/TEMPLATE.md` exactly under `touch`. A wildcard such as `tickets/**` does not count. You may edit the existing template, but you cannot delete it. Run `node --test test/template.test.mjs` to check these rules.

**What proves it works.**

- Without a review of the current code, `gate` refuses with `[review]`. With one from an agent that neither built nor planned the ticket, a fast ticket passes without evidence. The pull request lists what the checker ran under `What was run, and what happened`.
- In the full lane, `evidence` prints `Saved. Every result has evidence.` when nothing is missing.
- `gate` prints `is proven for code` and a fingerprint.
- After any code change, `gate` refuses with `The older review is for different code`.
- A builder who runs `review` is refused with `can't review it`.
- A `--later` note with a secret or a home folder path is refused with `Not saved`, and so is the review.
- After `bounce`, only new code or Rex clears the block. Rex's overrule covers the rejections made so far, not later ones.
- In the full lane, every result needs evidence from a different agent than the reviewer. Otherwise `gate` refuses with `[second-agent]`, also when a ticket became full after a checker approved it.
- In the full lane, after one of them sends the code back, `status` keeps `sent back` and names the other until it finishes. Then it shows `next: builder`, and `brief` lists every problem. Send-backs of the same code count once towards `limits.bounces`. When that limit parks the ticket, `bounce` still saves the rest of what the check found. Run `node --test test/fast-lane.test.mjs` to check this and the lanes.

**When bringing main in cancels proof.** If main changed a file the ticket's commits also changed, bringing main into the branch cancels the older review and evidence. This holds however the versions were combined, even when a builder keeps only the ticket's version or git merges without a conflict. It happens again each time main changes the file, even when main only puts an earlier version back. If main changed none of the ticket's files, the proof stays valid. Run `node --test test/main-changed.test.mjs` to check both.

**Traps.** Evidence marked `--local` was not repeated by GitHub. A picture shows one moment, so look at it yourself.
