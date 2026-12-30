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
    lines: 1500,
    commandMinutes: 10,
    fileLines: 500,
    tries: 3,
    bounces: 2,
    parallel: 4,
    proofMegabytes: 5,
  },
  fullLane: {},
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
