import { shorten, Stop } from "../lib/shell.mjs";
import { open, show } from "../lib/context.mjs";
import { failedSetup, replayEvidence, runChecks } from "../lib/runner.mjs";

export function gate({ cwd, flags }) {
  const view = open({ cwd, base: flags.base, head: flags.head });
  const problems = [...view.code, ...view.missing];
  if (problems.length) throw new Stop(`Not proven, so this can't merge:\n${show(problems)}`);
  return `${view.change.id} is proven for code ${view.change.fingerprint}.`;
}

export function ciChecks({ cwd, flags }) {
  const view = open({ cwd, base: flags.base, head: "HEAD" });
  if (!view.change.ticket) throw new Stop(show(view.code));
  if (!view.change.work.length) return `${view.change.id} has no code yet, so there is nothing to run.`;
  const setup = failedSetup(view.config, cwd);
  if (setup) throw new Stop(`${view.config.setup} failed:\n${shorten(setup.output)}`);
  const problems = [
    ...runChecks(view.change, view.config, console.log),
    ...replayEvidence(view.change, view.proof, view.config, console.log),
  ];
  if (problems.length) throw new Stop(`Checks failed:\n${show(problems)}`);
  return "Every check passed and every recorded command gave the same result again.";
}
