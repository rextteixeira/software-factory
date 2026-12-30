import { readFileSync } from "node:fs";
import { git, Stop } from "./shell.mjs";

export const CONFIG_FILE = "factory.config.json";
export const RULES_FILE = "factory/rules.json";

export const DEFAULTS = {
  setup: "",
  checks: [],
  tests: ["test/**", "tests/**", "**/*.test.*", "**/*.spec.*", "**/__tests__/**"],
  protected: [
    "factory/**",
    "factory.config.json",
    ".github/**",
    ".githooks/**",
    ".claude/**",
    ".codex/**",
    ".agents/**",
    "AGENTS.md",
    "CLAUDE.md",
  ],
  uncounted: ["**/package-lock.json", "**/pnpm-lock.yaml", "**/yarn.lock", "**/uv.lock"],
  featureMap: "docs/features",
  lookInAfterMinutes: 60,
  limits: {
    lines: 400,
    commandMinutes: 10,
    fileLines: 500,
    tries: 3,
    bounces: 2,
    parallel: 4,
    proofMegabytes: 5,
  },
  fullLane: {
    saves: "sav(e|ing)|rename_?(sync)?\\(|UserDefaults|storage|persist|backup|overwrite|indexedDB|(write|append)_?(file|text|bytes|stream)|\\.write\\(",
    payments: "pay(?!load)|checkout|billing|invoice|refund|subscription|purchase|charge|credit[ _-]?card|stripe(?!d|s)",
    "deleting data": "delet(e|ing|ion)|destroy|erase|purge|(?<!s)wipe|truncate|unlink|\\brm\\b|rm(Sync|dir|tree)|remove_?(all|item|file|user|account|record|data)|\\.(remove|clear)\\(",
    "sign-in": "(sign|log)[ _-]?(up|out|in(?!g))|auth(?!or(?!i))|password|passcode|passkey|session|cookie|permission|jwt",
    secrets: "secret|token|credential|encrypt|decrypt|(api|private)[ _-]?key|\\.env\\b",
    "database changes": "database|migrat|schema|sql|postgres|mongo|prisma|supabase|firestore|\\bdb\\b|insert\\s+into|update\\s+\\S+\\s+set\\b|(create|alter|drop)[\\s_]+(table|index|column)",
  },
  night: { stopAt: "06:30", tickets: 5, supervisedRunsFirst: 2 },
  agents: {},
};

function readJsonAt(cwd, ref, file) {
  const text = git(["show", `${ref}:${file}`], { cwd, allowFail: true });
  if (text === null) throw new Stop(`${file} is missing on ${ref}`);
  return JSON.parse(text);
}

export function readConfig(cwd, ref) {
  const own = readJsonAt(cwd, ref, CONFIG_FILE);
  return {
    ...DEFAULTS,
    ...own,
    lookInAfterMinutes: own.lookInAfterMinutes ?? own.limits?.minutes ?? DEFAULTS.lookInAfterMinutes,
    limits: { ...DEFAULTS.limits, ...own.limits },
    fullLane: { ...DEFAULTS.fullLane, ...own.fullLane },
    night: { ...DEFAULTS.night, ...own.night },
  };
}

export function readRules(cwd, ref) {
  return readJsonAt(cwd, ref, RULES_FILE);
}

export function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch (error) {
    throw new Stop(`${file} can't be read as JSON: ${error.message}`);
  }
}
