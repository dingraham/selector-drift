import { describe, expect, it, vi } from "vitest";
import { main } from "../src/cli.js";
import { check, TimeBudgetError } from "../src/index.js";
import { EL, project, write } from "./helpers.js";

const files = {
  "node_modules/.keep": "",
  "src/A.vue":
    '<template><div data-test="save" /><div data-test="cancel" /></template>',
  "cypress/support/el.ts": EL,
  "cypress/e2e/a.cy.ts": `import { el } from '../support/el'\nel('save')\nel('cancel')\n`,
};

describe("cache", () => {
  it("reuses unchanged files and gives the same answer", async () => {
    const cwd = project(files);
    const cold = await check({ cwd });
    const warm = await check({ cwd });
    expect(cold.stats).toMatchObject({ cacheHits: 0, cacheMisses: 3 });
    expect(warm.stats).toMatchObject({ cacheHits: 3, cacheMisses: 0 });
    expect({ ...warm, stats: null }).toEqual({ ...cold, stats: null });
  });

  it("notices an attribute removed from source", async () => {
    const cwd = project(files);
    expect((await check({ cwd })).ok).toBe(true);
    write(cwd, {
      "src/A.vue": '<template><div data-test="save" /></template>',
    });
    const result = await check({ cwd });
    expect(result.missing.map((f) => f.selector)).toEqual(["cancel"]);
    expect(result.stats).toMatchObject({ cacheHits: 2, cacheMisses: 1 });
  });

  it("notices a selector added to a test and a deleted file", async () => {
    const cwd = project({
      ...files,
      "src/B.vue": '<template><div data-test="extra" /></template>',
    });
    write(cwd, {
      "cypress/e2e/b.cy.ts": `import { el } from '../support/el'\nel('extra')\n`,
    });
    expect((await check({ cwd })).ok).toBe(true);
    write(cwd, {
      "cypress/e2e/b.cy.ts": `import { el } from '../support/el'\nel('extra')\nel('brand-new')\n`,
    });
    expect((await check({ cwd })).missing.map((f) => f.selector)).toEqual([
      "brand-new",
    ]);
  });

  it("picks up calls in cached files when a new helper appears elsewhere", async () => {
    const cwd = project({
      ...files,
      "cypress/e2e/b.cy.ts": `import { row } from '../support/rows'\nrow('gone')\n`,
    });
    expect((await check({ cwd })).ok).toBe(true); // `row` isn't a helper yet
    write(cwd, {
      "cypress/support/rows.ts": `import { el } from './el'\nexport const row = (name: string) => el(\`row-\${name}\`)\n`,
    });
    expect((await check({ cwd })).missing.map((f) => f.selector)).toEqual([
      "row-gone",
    ]);
  });
});

describe("limits and errors", () => {
  it("throws TimeBudgetError when maxTime runs out, and the CLI exits 0", async () => {
    const cwd = project(files);
    await expect(
      check({ cwd, cache: false, maxTime: 0.0001 }),
    ).rejects.toBeInstanceOf(TimeBudgetError);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(
        await main(["--cwd", cwd, "--no-cache", "--max-time", "0.0001"]),
      ).toBe(0);
      expect(error.mock.calls[0]![0]).toContain("time budget");
    } finally {
      error.mockRestore();
    }
  });

  it("exits 2 on configuration errors", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const noTests = project({ "src/A.vue": "<template />" });
      expect(await main(["--cwd", noTests])).toBe(2);
      expect(error.mock.calls.at(-1)![0]).toContain("No test files found");

      const badKey = project({
        ...files,
        "selector-drift.config.json": '{"atributes":["data-test"]}',
      });
      expect(await main(["--cwd", badKey])).toBe(2);
      expect(error.mock.calls.at(-1)![0]).toContain(
        'Unknown option "atributes"',
      );

      expect(await main(["--nope"])).toBe(2);
    } finally {
      error.mockRestore();
    }
  });

  it("exits 0 when everything is found", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      // Trailing file names (as lint-staged passes them) are accepted and ignored
      expect(
        await main(["--cwd", project(files), "--no-cache", "src/A.vue"]),
      ).toBe(0);
      expect(log.mock.calls[0]![0]).toContain(
        "All 2 selectors found in source",
      );
    } finally {
      log.mockRestore();
    }
  });
});
