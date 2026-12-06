// How the stage's browser row (design-stage.test.ts, "stage AC-5") reads the stage at rest.

/** What the row reads of a page: the stage's draw count and state, and a wait. */
export interface StageReader {
  draws(): Promise<number>;
  state(): Promise<string | null>;
  wait(ms: number): Promise<void>;
}

/**
 * The stage at rest: it reports `expected`, where one is given, and its count of draws has held
 * for 300 ms. A count that holds while the state is still on the way is a frame the machine did
 * not draw, not a rest; at most a hundred reads, 30 s at the least.
 */
export async function rest(page: StageReader, expected?: string): Promise<number> {
  let state: string | null = null;
  for (let last = -1, tries = 0; tries < 100; tries += 1) {
    const now = await page.draws();
    state = await page.state();
    if (now === last && (expected === undefined || state === expected)) return now;
    last = now;
    await page.wait(300);
  }
  throw new Error(
    expected === undefined
      ? "the stage never came to rest"
      : `the stage never reached "${expected}" (last "${state}")`,
  );
}
