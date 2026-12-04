import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { elapsedMs, transitionTimer, type TimerJournal } from "../src/time.ts";

type Step = { action: "pause" | "resume" | "stop"; at: number; elapsedMs?: number; error?: string };
const fixtures: { name: string; journal: TimerJournal; steps: Step[]; expected: TimerJournal }[] =
  JSON.parse(readFileSync(new URL("../../contracts/fixtures/timer-transitions.json", import.meta.url), "utf8"));

for (const fixture of fixtures) {
  test(fixture.name, () => {
    let journal = fixture.journal;
    for (const step of fixture.steps) {
      const result = transitionTimer(journal, step.action, step.at);
      if (step.error) {
        assert.equal(result, step.error);
      } else {
        assert.ok(typeof result === "object");
        journal = result;
        assert.equal(elapsedMs(journal, step.at), step.elapsedMs);
      }
    }
    assert.deepEqual(journal, fixture.expected);
  });
}
