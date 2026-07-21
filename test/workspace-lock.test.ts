import assert from "node:assert/strict";
import test from "node:test";
import { withWorkspaceLock } from "../src/workspace-lock.js";

test("workspace mutations are serialized by workspace while unrelated workspaces proceed", async () => {
  const events: string[] = [];
  let releaseFirst!: () => void;
  const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });

  const first = withWorkspaceLock("a", async () => {
    events.push("a1-start");
    await firstGate;
    events.push("a1-end");
  });
  const second = withWorkspaceLock("a", async () => { events.push("a2"); });
  const independent = withWorkspaceLock("b", async () => { events.push("b1"); });

  await independent;
  assert.deepEqual(events, ["a1-start", "b1"]);
  releaseFirst();
  await Promise.all([first, second]);
  assert.deepEqual(events, ["a1-start", "b1", "a1-end", "a2"]);
});
