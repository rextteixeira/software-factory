# Proof

**What it does.** Records what the real app did and who checked the code, tied to that exact code.

**How to get to it.** The verifier runs `evidence`. The reviewer runs `review` or `bounce`. GitHub runs `gate` and `ci-checks` on every pull request.

**How to drive it.** `node --test test/cheating.test.mjs` walks the whole path with stand-in agents.

**Leaving notes for later.** The reviewer adds `--later "small problem"` to `review`, once per note. The approval counts as usual. `finish`, `report` and the pull request show the notes, and `notes` lists them. Run `node --test test/notes.test.mjs`.

**Checking ticket scope.** Run `node factory/cli.mjs new draft.md`. Before creating a branch, it names and refuses entries under `touch` reserved for the factory (`tickets/` and `proof/`, except for the template below). Protected files and folders need `gates: yes`. A wildcard such as `**/*.md` can still include ordinary files. The gate checks each actual edit independently. Run `node --test test/touch.test.mjs` to check draft refusals.

**Editing the ticket template.** Set `gates: yes` and list `tickets/TEMPLATE.md` exactly under `touch`. A wildcard such as `tickets/**` does not count. You may edit the existing template, but you cannot delete it. Run `node --test test/template.test.mjs` to check these rules.

**What proves it works.**

- `evidence` prints `Saved. Every result has evidence.` when nothing is missing.
- `gate` prints `is proven for code` and a fingerprint.
- After any code change, `gate` refuses with `Older evidence is for different code`.
- A builder who runs `review` is refused with `can't review it`.
- A `--later` note with a secret or a home folder path is refused with `Not saved`, and so is the review.
- After `bounce`, only new code or Rex clears the block. Rex's overrule covers the rejections made so far, not later ones.
- On a high risk ticket, every result needs evidence from a different agent than the reviewer.

**When bringing main in cancels proof.** If main changed a file the ticket's commits also changed, bringing main into the branch cancels the older evidence and review. This holds however the versions were combined, even when a builder keeps only the ticket's version or git merges without a conflict. It happens again each time main changes the file, even when main only puts an earlier version back. If main changed none of the ticket's files, the proof stays valid. Run `node --test test/main-changed.test.mjs` to check both.

**Traps.** Evidence marked `--local` was not repeated by GitHub. A picture shows one moment, so look at it yourself.
