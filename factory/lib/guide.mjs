export const START = "<!-- factory:start -->";
export const END = "<!-- factory:end -->";

const MARKER = `(?:${START}|${END})`;
const MARKED = new RegExp(`${MARKER}(?:[\\s\\S]*${MARKER})?`);
const LOADER = "@AGENTS.md";
const LINK = /^1[26]0000$/;
const NOTE = /^(?!```).*[\p{L}\p{N}]/u;
const CODE = /(?<![`\\])(`+)(?!`).*?(?<!`)\1(?!`)/g;
const TICKS = /`+/g;
const COMMENT = /^<!--(?!.*<!--).*-->$/;
const FENCE = /^( {0,3})(`{3,}(?=[^`]*$)|~{3,})/;
const FENCED = /^ {0,3}(?:```|~~~)/;
const CLOSES = /^(?:`+|~+)[ \t]*$/;
const RISKY = /```|~~~|<!--|^[^\p{L}]*<(?:pre|script|style|textarea|[^a-z/])/iu;
const TAG = /^[^\p{L}\n]*</mu;
const NAMELESS = /\]:[ \t]*$/;
const UNFINISHED = /[`<[|]|:-|-:/;
const TABLE = /^\r?\n(?=.*[|:])[ \t|:-]+(?:\r?\n|$)/;

const linesOf = (text) => text.split("\n").map((line) => line.trim());

const plain = (line) => line.replace(CODE, "");
const closes = (line, { indent, mark }) => line.startsWith(indent + mark) && CLOSES.test(line.slice(indent.length));

function placeOf(above, part, below) {
  const lines = above.split(/\r\n?|\n/);
  if (lines.pop() || lines[0]?.startsWith("---")) return "unsure";
  let fence = null;
  let paragraph = "";
  for (const line of lines) {
    if (fence) {
      if (line.trim() && !line.startsWith(fence.indent)) return "unsure";
      if (!line.trim().startsWith(fence.mark)) continue;
      if (!closes(line, fence)) return "unsure";
      fence = null;
      continue;
    }
    if (COMMENT.test(line)) continue;
    const [, indent, mark] = FENCE.exec(line) ?? [];
    if (mark) {
      if (NAMELESS.test(paragraph) || TAG.test(paragraph)) return "unsure";
      fence = { indent, mark };
    } else if (RISKY.test(line)) return "unsure";
    paragraph = mark || /^[ \t]*$/.test(line) ? "" : `${paragraph}\n${plain(line)}`;
  }
  if (fence) {
    const closed = part.startsWith(fence.indent) && below.split(/\r\n?|\n/).some((line) => closes(line, fence));
    return closed ? "example" : "unsure";
  }
  return UNFINISHED.test(paragraph) || TABLE.test(below) ? "unsure" : "open";
}

function split(text, start, part) {
  const above = text.slice(0, start);
  const below = text.slice(start + part.length);
  return { above, part, below, place: placeOf(above, part, below) };
}

function quoted({ above, part }) {
  if (plain(part).includes(LOADER)) return false;
  const marks = part.match(TICKS);
  const opens = (line) => plain(line).match(TICKS)?.some((mark) => marks.includes(mark));
  const lines = above.split("\n").slice(0, -1);
  const lastBreak = lines.findLastIndex((line) => !line.trim() || FENCED.test(line));
  return !lines.slice(lastBreak + 1).some(opens);
}

function markedPart(text) {
  const match = MARKED.exec(text);
  return match && split(text, match.index, match[0]);
}

function loaders(text) {
  return [...text.matchAll(/^.*@AGENTS\.md.*$/gm)]
    .map((match) => split(text, match.index, match[0]))
    .filter((loader) => loader.place !== "example" && !quoted(loader));
}

function crossed(old, now) {
  const switched = (measure) => {
    const gained = ["above", "below"].map((side) => measure(linesOf(now[side])) - measure(linesOf(old[side])));
    return gained.some((count) => count > 0) && gained.some((count) => count < 0);
  };
  const isNote = (line) => NOTE.test(line);
  const notes = new Set(linesOf(`${old.above}\n${old.below}`).filter(isNote));
  return switched((lines) => Number(lines.some(isNote))) || [...notes].some((note) => switched((lines) => lines.filter((line) => line === note).length));
}

function differs(old, now) {
  if (!old || !now) return old !== now;
  const unseen = now.place !== "open" && (old.place === "open" || old.above !== now.above);
  return old.part !== now.part || unseen || crossed(old, now);
}

function loaderDiffers(before, after) {
  const [old, now] = [loaders(before), loaders(after)];
  const lines = (found) => JSON.stringify(found.map(({ part }) => part));
  return differs(old[0], now[0]) || lines(old) !== lines(now);
}

export function changesFactoryPart({ path, status, oldMode, mode, before, after }) {
  if (path !== "AGENTS.md" && path !== "CLAUDE.md") return false;
  if (status === "D" || LINK.test(oldMode) || LINK.test(mode) || before === null || after === null) return true;
  return differs(markedPart(before), markedPart(after)) || (path === "CLAUDE.md" && loaderDiffers(before, after));
}
