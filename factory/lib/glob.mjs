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

function alternatives(glob) {
  const list = /\{([^{}]*)\}/.exec(glob);
  return list ? list[1].split(",").flatMap((part) => alternatives(glob.replace(list[0], () => part))) : [glob];
}

function shareCharacter(left, right) {
  const pair = [left, right];
  return left === right || pair.includes(ANY) || (pair.some((char) => "*?".includes(char)) && !pair.includes("/"));
}

function shareFile(one, other) {
  const repeats = (char) => char === ANY || char === "*";
  const reached = new Set(["0 0"]);
  for (const place of reached) {
    const [i, j] = place.split(" ").map(Number);
    const [left, right] = [one[i], other[j]];
    if (repeats(left)) reached.add(`${i + 1} ${j}`);
    if (repeats(right)) reached.add(`${i} ${j + 1}`);
    if (left && right && shareCharacter(left, right)) reached.add(`${repeats(left) ? i : i + 1} ${repeats(right) ? j : j + 1}`);
  }
  return reached.has(`${one.length} ${other.length}`);
}

export function overlap(globs, others) {
  const [ours, theirs] = [globs, others].map((list) =>
    list.flatMap((glob) => alternatives(glob.replaceAll("**/", `{,${ANY}/}`).replaceAll("**", ANY))));
  return ours.some((one) => theirs.some((other) => shareFile(one, other)));
}
