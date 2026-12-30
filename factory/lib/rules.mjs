import { matchesAny } from "./glob.mjs";

const LEAKS = ["secret", "home-path"];

export const leakRules = (book) => book.rules.filter((rule) => LEAKS.includes(rule.id));

const compiled = (rule) => new RegExp(rule.pattern, "gm");

export function countMatches(rule, text) {
  return [...text.matchAll(compiled(rule))].length;
}

export function matchingLines(rule, text) {
  return [...text.matchAll(compiled(rule))].map((match) => {
    const line = text.slice(0, match.index).split("\n").length;
    return { line, text: text.split("\n")[line - 1].trim() };
  });
}

export function rulesFor(path, { rules, ignore = [] }) {
  if (matchesAny(path, ignore)) return [];
  return rules.filter((rule) => matchesAny(path, rule.files) && !matchesAny(path, rule.skip));
}

function movedLines(files, book) {
  const moved = new Map(book.rules.map((rule) => [rule.id, new Map()]));
  for (const { path, before, after } of files) {
    for (const rule of rulesFor(path, book)) {
      const left = matchingLines(rule, after).map((hit) => hit.text);
      for (const { text } of matchingLines(rule, before)) {
        const index = left.indexOf(text);
        if (index >= 0) left.splice(index, 1);
        else moved.get(rule.id).set(text, (moved.get(rule.id).get(text) ?? 0) + 1);
      }
    }
  }
  return moved;
}

function takeOne(counts, text) {
  const count = counts.get(text) ?? 0;
  if (count > 0) counts.set(text, count - 1);
  return count > 0;
}

function excepted(book, rule, path, today) {
  return (book.exceptions ?? []).some(
    (item) => item.rule === rule.id && item.file === path && item.reason && new Date(item.expires) > today,
  );
}

function leaksIn(rule, text) {
  return [...text.matchAll(compiled(rule))].map((match) => {
    const value = match[0].startsWith("-----BEGIN") ? text.slice(match.index).split("-----END")[0] : match[0];
    return { value, line: text.slice(0, match.index).split("\n").length };
  });
}

export function returningLeaks(files, book, today = new Date()) {
  return leakRules(book).flatMap((rule) => {
    const found = files.map((file) => ({ ...file, old: leaksIn(rule, file.before), now: leaksIn(rule, file.after) }));
    const grew = (value, group) => {
      const count = (side) => group.flatMap((file) => file[side]).filter((leak) => leak.value === value).length;
      return count("now") > count("old");
    };
    return found.filter((file) => file.restored).flatMap((file) => {
      const { path, now } = file;
      if (!rulesFor(path, book).includes(rule) || excepted(book, rule, path, today)) return [];
      const back = now.find(({ value }) => grew(value, [file]) && grew(value, found));
      return back ? [{ code: rule.id, message: `${path}:${back.line} would come back.`, fix: rule.fix }] : [];
    });
  });
}

export function ruleProblems(files, book, today = new Date()) {
  const problems = [];
  const moved = movedLines(files, book);
  const restoredFirst = [...files].sort((a, b) => Boolean(b.restored) - Boolean(a.restored));
  for (const { path, before, after, restored } of restoredFirst) {
    for (const rule of rulesFor(path, book)) {
      const extra = countMatches(rule, after) - countMatches(rule, before);
      if (extra <= 0) continue;
      if (excepted(book, rule, path, today)) continue;
      const known = new Set(matchingLines(rule, before).map((hit) => hit.text));
      const hits = matchingLines(rule, after);
      const fresh = hits.filter((candidate) => !known.has(candidate.text) && !takeOne(moved.get(rule.id), candidate.text));
      const arrived = hits.filter((candidate) => !known.has(candidate.text)).length - fresh.length;
      if (extra <= arrived || restored) continue;
      const hit = fresh[0] ?? hits.at(-1);
      problems.push({
        code: rule.id,
        message: `${path}:${hit.line} ${hit.text.slice(0, 80)}`,
        fix: rule.fix,
      });
    }
  }
  return problems;
}

export function bookProblems(book) {
  const problems = [];
  const seen = new Set();
  for (const rule of book.rules) {
    if (seen.has(rule.id)) problems.push(`${rule.id}: this id is used twice`);
    seen.add(rule.id);
    if (!rule.fix) problems.push(`${rule.id}: say how to fix it`);
    if (!rule.bad?.length || !rule.good?.length) problems.push(`${rule.id}: needs bad and good examples`);
    for (const text of rule.bad ?? []) {
      if (countMatches(rule, text) === 0) problems.push(`${rule.id}: does not catch its bad example: ${text}`);
    }
    for (const text of rule.good ?? []) {
      if (countMatches(rule, text) > 0) problems.push(`${rule.id}: wrongly catches its good example: ${text}`);
    }
  }
  for (const item of book.exceptions ?? []) {
    if (!item.rule || !item.file || !item.reason || Number.isNaN(Date.parse(item.expires))) {
      problems.push(`exception for ${item.rule ?? "?"}: needs rule, file, reason and an expires date`);
    }
  }
  return problems;
}
