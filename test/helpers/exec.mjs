import { spawnSync } from "node:child_process";

const [program, ...args] = process.argv.slice(2);
const result = spawnSync(program, args, { stdio: "inherit" });
process.exitCode = result.status ?? 1;
