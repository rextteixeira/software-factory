export const START = "<!-- factory:start -->";
export const END = "<!-- factory:end -->";

const MARKER = `(?:${START}|${END})`;
const MARKED = new RegExp(`${MARKER}(?:[\\s\\S]*${MARKER})?`);
const LOADER = "@AGENTS.md";
const LINK = /^1[26]0000$/;
const NOTE = /^(?!```).*[\p{L}\p{N}]/u;
const CODE = /(?<!`)(`+)(?!`).*?(?<!`)\1(?!`)/g;
const COMMENT = /^<!--(?!.*<!--).*-->$/;
const FENCE = /^(?:`{3,}(?=[^`]*$)|~{3,}(?=.*$))/;
const CLOSES = /^(?:`+|~+)[ \t]*$/;
const RISKY = /```|~~~|<!--|^[^\p{L}]*</u;
const NAMELESS = /\]:[ \t]*$/;
const UNFINISHED = /[`<[|]|:-|-:/;
const TABLE = /^\r?\n(?=.*[|:])[ \t|:-]+(?:\r?\n|$)/;
const INDENTED = /^(?: {4}|\t)/;

const linesOf = (text) => text.split("\n").map((line) => line.trim());

function placeAfter(above) {
  const lines = above.split(/\r\n?|\n/);
  if (lines.pop() || lines[0]?.startsWith("---")) return "unsure";
  let fence = "";
  let paragraph = "";
  for (const line of lines) {
    if (fence) {
      if (!line.trim().startsWith(fence)) continue;
      if (!CLOSES.test(line)) return "unsure";
      fence = "";
      continue;
    }
    if (COMMENT.test(line)) continue;
    const [opened = ""] = FENCE.exec(line) ?? [];
    if (opened ? NAMELESS.test(paragraph) : RISKY.test(line)) return "unsure";
    fence = opened;
    paragraph = opened || /^[ \t]*$/.test(line) ? "" : paragraph + line;
  }
  if (fence) return "example";
  return UNFINISHED.test(paragraph) ? "unsure" : "open";
}

function split(text, start, part) {
  const above = text.slice(0, start);
  const below = text.slice(start + part.length);
  return { above, part, below, place: TABLE.test(below) ? "unsure" : placeAfter(above) };
}

function markedPart(text) {
  const match = MARKED.exec(text);
  return match && split(text, match.index, match[0]);
}

function loaders(text) {
  return [...text.matchAll(/^.*@AGENTS\.md.*$/gm)]
    .filter(([line]) => !COMMENT.test(line) && line.replace(CODE, "").includes(LOADER))
    .map((match) => split(text, match.index, match[0]))
    .filter(({ place }) => place !== "example");
}

function repeats(text) {
  const loading = loaders(text).filter(({ place, part }) => place === "open" && !INDENTED.test(part));
  return JSON.stringify(loading.map(({ part }) => part));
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
  const [[old], [now]] = [loaders(before), loaders(after)];
  return differs(old, now) || (Boolean(old) && repeats(old.below) !== repeats(now.below));
}

export function changesFactoryPart({ path, status, oldMode, mode, before, after }) {
  if (path !== "AGENTS.md" && path !== "CLAUDE.md") return false;
  if (status === "D" || LINK.test(oldMode) || LINK.test(mode) || before === null || after === null) return true;
  return differs(markedPart(before), markedPart(after)) || (path === "CLAUDE.md" && loaderDiffers(before, after));
}
