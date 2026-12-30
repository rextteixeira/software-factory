export const START = "<!-- factory:start -->";
export const END = "<!-- factory:end -->";

const MARKER = `(?:${START}|${END})`;
const MARKED = `${MARKER}(?:[\\s\\S]*${MARKER})?`;
const PARTS = new Map([
  ["AGENTS.md", new RegExp(MARKED, "g")],
  ["CLAUDE.md", new RegExp(`${MARKED}|^.*@AGENTS\\.md.*$`, "gm")],
]);
const LINK = /^1[26]0000$/;
const NOTE = /^(?!```).*[\p{L}\p{N}]/u;
const CLOSED = /<!--[\s\S]*?-->|(?<![`~])(`+|~{3,})(?![`~])[\s\S]*?(?<![`~])\1(?![`~])/g;
const OPENER = /<!--|`|~~~/;

const linesOf = (text) => text.split("\n").map((line) => line.trim());
const isHidden = (above) => OPENER.test(above.replace(CLOSED, ""));
const partsOf = (text, part) => JSON.stringify([...text.matchAll(part)].map((match) => [match[0], isHidden(text.slice(0, match.index))]));

function crossed(before, after) {
  const [old, now] = [before, after].map((places) => places.map(linesOf));
  const switched = (measure) => {
    const gained = old.map((lines, place) => measure(now[place]) - measure(lines));
    return gained.some((count) => count > 0) && gained.some((count) => count < 0);
  };
  const isNote = (line) => NOTE.test(line);
  const notes = new Set(old.flat().filter(isNote));
  return switched((lines) => Number(lines.some(isNote))) || [...notes].some((note) => switched((lines) => lines.filter((line) => line === note).length));
}

export function changesFactoryPart({ path, status, oldMode, mode, before, after }) {
  const part = PARTS.get(path);
  if (!part) return false;
  if (status === "D" || LINK.test(oldMode) || LINK.test(mode) || before === null || after === null) return true;
  return partsOf(before, part) !== partsOf(after, part) || crossed(before.split(part), after.split(part));
}
