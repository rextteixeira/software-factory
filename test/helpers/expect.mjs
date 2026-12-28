import assert from "node:assert/strict";

export function refused(result, pattern) {
  assert.equal(result.ok, false, `should have been refused:\n${result.output}`);
  assert.match(result.output, pattern);
}

export function accepted(result) {
  assert.equal(result.ok, true, result.output);
}
