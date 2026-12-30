# Proof

**What it does.** Records what the real app did and who checked the code, tied to that exact code.

**How to get to it.** In the fast lane one checker runs `evidence` and `review`. In the full lane a verifier runs `evidence` and a different agent runs `review`. Any of them can run `bounce`. GitHub runs `gate` and `ci-checks` on every pull request.

**How to drive it.** `node --test test/cheating.test.mjs` walks the whole path with stand-in agents.

**Checking a fix in the fast lane.** A checker who finished the whole check adds `--summary` and `--tried` to `bounce`. After the fix, `take <id> --as checker` runs the commands recorded for that check again on the new code, in a separate folder it removes afterwards, and saves each one that still prints its expected text. It then prints the problems to repeat first, the `git diff` command for what changed since that check, and the results that still need proof by hand. Pictures and `--local` commands always do. What `take` saved names the earlier check, and stops counting as soon as that check does. The `review` that follows names the check it builds on. When `take` can't build on an earlier check, it says `Do a full check` and why. The full lane always gets a full check. Run `node --test test/recheck.test.mjs`.

**Leaving notes for later.** The reviewer adds `--later "small problem"` to `review`, once per note. The approval counts as usual. `finish`, `report` and the pull request show the notes, and `notes` lists them. Run `node --test test/notes.test.mjs`.

**Checking ticket scope.** Run `node factory/cli.mjs new draft.md`. Before creating a branch, it names and refuses entries under `touch` reserved for the factory (`tickets/` and `proof/`, except for the template below). Protected files and folders need `gates: yes`. A wildcard such as `**/*.md` can still include ordinary files. The gate checks each actual edit independently. Run `node --test test/touch.test.mjs` to check draft refusals.

**Editing the ticket template.** Set `gates: yes` and list `tickets/TEMPLATE.md` exactly under `touch`. A wildcard such as `tickets/**` does not count. You may edit the existing template, but you cannot delete it. Run `node --test test/template.test.mjs` to check these rules.

**What proves it works.**

- `evidence` prints `Saved. Every result has evidence.` when nothing is missing.
- `gate` prints `is proven for code` and a fingerprint.
- After any code change, `gate` refuses with `Older evidence is for different code`.
- `gate` refuses a review of a fix with `A full check is needed` and the reason, unless every check it builds on still counts. Each must be signed, unedited, made for the code in its commit by a checker who built nothing, and cover the whole ticket. The ticket must be in the fast lane then and now, and main must not have changed its files since, even if the branch doesn't contain that change yet.
- A builder who runs `review` is refused with `can't review it`.
- A `--later` note with a secret or a home folder path is refused with `Not saved`, and so is the review.
- After `bounce`, only new code or Rex clears the block. Rex's overrule covers the rejections made so far, not later ones.
- In the full lane, every result needs evidence from a different agent than the reviewer. Otherwise `gate` refuses with `[second-agent]`, also when a ticket became full after a checker approved it.
- In the full lane, after one of them sends the code back, `status` keeps `sent back` and names the other until it finishes. Then it shows `next: builder`, and `brief` lists every problem. Send-backs of the same code count once towards `limits.bounces`. When that limit parks the ticket, `bounce` still saves the rest of what the check found. Run `node --test test/fast-lane.test.mjs` to check this and the lanes.

**When bringing main in cancels proof.** If main changed a file the ticket's commits also changed, bringing main into the branch cancels the older evidence and review. This holds however the versions were combined, even when a builder keeps only the ticket's version or git merges without a conflict. It happens again each time main changes the file, even when main only puts an earlier version back. If main changed none of the ticket's files, the proof stays valid. Run `node --test test/main-changed.test.mjs` to check both.

**Traps.** Evidence marked `--local` was not repeated by GitHub. A picture shows one moment, so look at it yourself.
