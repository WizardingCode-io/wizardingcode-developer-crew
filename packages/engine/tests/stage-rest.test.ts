// Item 2026-12-06-001: the stage's browser row reads a beat at rest only once the stage reports
// the beat's own state, so a loaded machine that draws no frame for 300 ms mid-way is not read as
// at rest (release 0.43.0's step 3 failed so under a load average of 60 to 165).

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { rest, type StageReader } from "./stage-rest.ts";

const ITEM = "2026-12-06-001";

/** A stage that moves through `states`, one per frame, its draw count one per frame, and draws
 * no frame for the first `starved` reads, as a loaded machine does. */
function stage(states: string[], starved: number): StageReader & { reads: number } {
  let frame = 0;
  const reader = {
    reads: 0,
    async draws() {
      reader.reads += 1;
      if (reader.reads > starved && frame < states.length - 1) frame += 1;
      return frame;
    },
    async state() {
      return states[frame] ?? null;
    },
    async wait() {},
  };
  return reader;
}

test(`${ITEM} AC-1: a stage whose draw count holds while its state is still on the way is not read as at rest; it is once it reports the beat's state and its count holds`, async () => {
  const moving = stage(["0 0 0 0", "0.4 0.6 1 0.6", "0.8 1.3 1.9 1.3"], 3);
  const arrived = await rest(moving, "0.8 1.3 1.9 1.3");
  expect(await moving.state()).toBe("0.8 1.3 1.9 1.3");
  expect(arrived).toBe(2);
});

test(`${ITEM} AC-1: a stage that never reports the beat's state fails, naming the state it reached`, async () => {
  const stuck = stage(["0 0 0 0", "1.5 1.2 5.4 0"], 0);
  await expect(rest(stuck, "0.8 1.3 1.9 1.3")).rejects.toThrow(
    'the stage never reached "0.8 1.3 1.9 1.3" (last "1.5 1.2 5.4 0")',
  );
});

test(`${ITEM} AC-2: the reduced-motion case waits for the armed mark to go instead of a fixed wait`, () => {
  const row = readFileSync(join(import.meta.dir, "design-stage.test.ts"), "utf8");
  const start = row.indexOf('await page.emulateMedia({ reducedMotion: "reduce" });');
  expect(start).toBeGreaterThan(-1);
  const next = row.slice(start, row.indexOf("const still", start));
  expect(next).not.toContain("waitForTimeout");
  expect(next).toContain('!document.documentElement.classList.contains("stage-armed")');
});
