import { Stop } from "../lib/shell.mjs";
import { whoAmI } from "../lib/agent.mjs";
import { mergedIds, needId, openIds, refresh } from "../lib/context.mjs";
import { lockLedger, openNotes, readLedger, record, showNotes } from "../lib/ledger.mjs";

export function notes({ cwd, flags }) {
  if (flags.done === undefined) return showNotes(openNotes(readLedger(cwd))) || "No notes for later.";
  if (!flags.ticket) throw new Stop("Add --ticket with the id of the ticket that takes these notes over.");
  refresh(cwd);
  if (![...openIds(cwd), ...mergedIds(cwd)].includes(needId(flags.ticket))) throw new Stop(`Nothing was closed. ${flags.ticket} is not a ticket.`);
  lockLedger(cwd);
  const open = openNotes(readLedger(cwd));
  const numbers = [...new Set(flags.done.split(",").map((item) => item.trim()))];
  const unknown = numbers.filter((item) => !open.some((note) => String(note.number) === item));
  if (unknown.length) throw new Stop(`Nothing was closed. ${unknown.join(", ") || "An empty number"} is not an open note. Run: node factory/cli.mjs notes`);
  record({ type: "notes-done", notes: numbers.map(Number), into: flags.ticket, by: whoAmI().name }, cwd);
  return `Closed ${numbers.join(", ")}. ${flags.ticket} takes over.`;
}
