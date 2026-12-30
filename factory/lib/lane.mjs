const PROOF = { verifier: "evidence", reviewer: "review" };

const full = (why) => ({ name: "full", why });

export const showLane = ({ name, why }) => (why ? `${name} lane, ${why}` : `${name} lane`);

export function listProblems(list) {
  return Object.entries(list).flatMap(([topic, pattern]) => {
    if (typeof pattern !== "string") return [`fullLane: ${topic} needs a pattern between quotes`];
    try {
      new RegExp(pattern);
      return [];
    } catch (error) {
      return [`fullLane: ${topic} can't be used: ${error.message}`];
    }
  });
}

export function laneOf({ ticket, work }, { fullLane }) {
  if (!ticket) return full("the ticket can't be read");
  if (ticket.risk !== "normal") return full(`risk: ${ticket.risk}`);
  if (ticket.gates) return full("gates: yes");
  if (ticket.unclear) return full(`"${ticket.unclear.trim()}" is unclear`);
  const [broken] = listProblems(fullLane);
  if (broken) return full(broken);
  const topicOf = (path) => Object.keys(fullLane).find((topic) => new RegExp(fullLane[topic], "i").test(path));
  const path = [...ticket.touch, ...work.map((file) => file.path)].find(topicOf);
  return path ? full(`${path} matches ${topicOf(path)}`) : { name: "fast" };
}

export function unfinishedChecker({ lane, missing }) {
  const roles = missing.filter((item) => item.code === "bounced").map((item) => item.role);
  if (lane.name === "fast" || !roles.every((role) => PROOF[role])) return null;
  return Object.keys(PROOF).find((role) => !roles.includes(role) && missing.some((item) => item.code === PROOF[role])) ?? null;
}
