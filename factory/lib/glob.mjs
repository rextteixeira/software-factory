const SPECIAL = /[.+^$()|[\]\\]/g;

export function globToRegExp(glob) {
  let out = "";
  let depth = 0;
  for (let i = 0; i < glob.length; i += 1) {
    const char = glob[i];
    if (glob.startsWith("**/", i)) {
      out += "(?:.*/)?";
      i += 2;
    } else if (glob.startsWith("**", i)) {
      out += ".*";
      i += 1;
    } else if (char === "*") out += "[^/]*";
    else if (char === "?") out += "[^/]";
    else if (char === "{") {
      out += "(?:";
      depth += 1;
    } else if (char === "}" && depth > 0) {
      out += ")";
      depth -= 1;
    } else if (char === "," && depth > 0) out += "|";
    else out += char.replace(SPECIAL, "\\$&");
  }
  return new RegExp(`^${out}$`, "s");
}

export function matchesAny(path, globs = []) {
  return globs.some((glob) => globToRegExp(glob).test(path));
}

const ANY = "\0";
const WILD = [ANY, "*", "?"];
const MOST_ALTERNATIVES = 256;

function alternatives(glob) {
  const pending = [glob.replaceAll("**/", `{,${ANY}/}`).replaceAll("**", ANY)];
  const found = [];
  while (pending.length) {
    if (pending.length + found.length > MOST_ALTERNATIVES) return null;
    const next = pending.pop();
    const list = /\{([^{}]*)\}/.exec(next);
    if (!list) found.push(next);
    else for (const part of list[1].split(",")) pending.push(next.replace(list[0], () => part));
  }
  return found;
}

function shareCharacter(left, right) {
  const pair = [left, right];
  if (!pair.some((char) => WILD.includes(char))) return left === right;
  return pair.includes(ANY) || !pair.includes("/");
}

function shareFile(one, other) {
  const repeats = (char) => char === ANY || char === "*";
  const seen = new Set();
  const pending = [[0, 0]];
  while (pending.length) {
    const [i, j] = pending.pop();
    if (i === one.length && j === other.length) return true;
    if (seen.has(`${i} ${j}`)) continue;
    seen.add(`${i} ${j}`);
    const [left, right] = [one[i], other[j]];
    if (repeats(left)) pending.push([i + 1, j]);
    if (repeats(right)) pending.push([i, j + 1]);
    if (left && right && shareCharacter(left, right)) pending.push([repeats(left) ? i : i + 1, repeats(right) ? j : j + 1]);
  }
  return false;
}

export function overlap(globs, others) {
  const [ours, theirs] = [globs, others].map((list) => list.map(alternatives));
  if ([...ours, ...theirs].includes(null)) return true;
  return ours.flat().some((one) => theirs.flat().some((other) => shareFile(one, other)));
}
