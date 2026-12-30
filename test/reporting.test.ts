/**
 * What a run reports about itself: the counts have to add up, and a run that checked
 * nothing, or could not read a file, must not look like one where all is well.
 */
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { Cache } from "../src/cache.js";
import { main } from "../src/cli.js";
import type { TestFacts } from "../src/extract-tests.js";
import { check, formatReport, TimeBudgetError } from "../src/index.js";
import { project } from "./helpers.js";

const APP = {
  "src/A.vue":
    '<template><button data-test="save">x</button><i data-test="cancel" /></template>',
};
const run = (test: string, more: Record<string, string> = {}) =>
  check({
    cwd: project({ ...APP, "cypress/e2e/a.cy.ts": test, ...more }),
    cache: false,
  });

describe("a test file that cannot be read", () => {
  const broken = {
    "cypress/e2e/broken.cy.ts": `describe('x', () => {\n  cy.get('[data-test="gone"]'\n`,
  };

  it("fails the check and says where", async () => {
    const result = await run(`cy.get('[data-test="save"]')`, broken);
    expect(result.ok).toBe(false);
    expect(result.missing).toEqual([]);
    expect(result.unparsed).toHaveLength(1);
    expect(result.unparsed[0]).toMatchObject({
      file: "cypress/e2e/broken.cy.ts",
    });
    expect(result.unparsed[0]!.line).toBeGreaterThan(0);
    expect(result.unparsed[0]!.message).not.toBe("");
    expect(result.stats.unparsed).toBe(1);

    const report = formatReport(result);
    expect(report).toContain(
      "✖ 1 test file could not be read, so its selectors were not checked",
    );
    expect(report).toContain("cypress/e2e/broken.cy.ts:");
    expect(report).not.toContain("✔ All 1 selector found in source\n");
    expect(report).toContain("1 file not read");
  });

  it("exits 1 from the CLI", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      const cwd = project({
        ...APP,
        "cypress/e2e/a.cy.ts": `cy.get('[data-test="save"]')`,
        ...broken,
      });
      expect(await main(["--cwd", cwd, "--no-cache"])).toBe(1);
    } finally {
      log.mockRestore();
    }
  });

  it("says nothing of a file that reads fine", async () => {
    const result = await run(`cy.get('[data-test="save"]')`);
    expect(result.unparsed).toEqual([]);
    expect(formatReport(result)).not.toContain("could not be read");
  });
});

describe("a run that could check nothing", () => {
  it("does not report that all selectors were found", async () => {
    const result = await run(
      'const id = Cypress.env(\'ID\')\ncy.get(`[data-test="${id}"]`)\ncy.get(`[data-test="${id}"]`).click()',
    );
    expect(result.stats).toMatchObject({ uses: 2, selectors: 0, skipped: 2 });
    const report = formatReport(result);
    expect(report).toContain(
      "⚠ 2 selector uses found in your tests, and none could be checked.",
    );
    expect(report).not.toContain("✔");
  });

  it("still says so when there are no selectors at all", async () => {
    const report = formatReport(await run(`cy.visit('/')`));
    expect(report).toContain("⚠ No selectors found in your tests.");
  });
});

describe("a selector of which too little is known", () => {
  it("is skipped, not counted as found", async () => {
    const result = await run(
      'const a = Cypress.env(\'A\'), b = Cypress.env(\'B\')\ncy.get(`[data-test="${a}-${b}"]`)\ncy.get(`[data-test="${a}_${b}"]`)\ncy.get(`[data-test="sav${b}"]`)',
    );
    expect(result.skipped.map((site) => site.line)).toEqual([2, 3]);
    expect(result.stats.matched).toEqual({ exact: 0, pattern: 1, loose: 0 });
    expect(result.stats.selectors).toBe(1);
  });
});

describe("the counts", () => {
  it("count a selector once, however often it is used", async () => {
    const result = await run(
      [
        `cy.get('[data-test="save"]')`,
        `cy.get('[data-test="save"]').click()`,
        `cy.get('[data-test="save"]').should('exist')`,
        `cy.get('[data-test="cancel"]')`,
        `cy.get('[data-test="gone"]')`,
        `cy.get('[data-test="gone"]').click()`,
      ].join("\n"),
    );
    expect(result.stats).toMatchObject({
      uses: 6,
      selectors: 3,
      matched: { exact: 2, pattern: 0, loose: 0 },
      missing: 2,
    });
    const report = formatReport(result);
    expect(report).toContain(
      "✖ 1 selector used in tests but not found in source, in 2 places",
    );
    expect(report).toContain("6 selector uses in 1 test file");
    expect(report).toContain(
      "3 selectors: 2 matched (2 exact, 0 pattern, 0 loose) · 1 missing · 0 uses skipped",
    );
  });

  it("count a selector that is also passed to a call as one use", async () => {
    // The string names a test attribute and a class: read twice, used once
    const result = await run(`cy.get('[data-test="save"].primary')`, {
      "src/B.vue": '<template><b class="primary" /></template>',
    });
    expect(result.stats).toMatchObject({ uses: 1, selectors: 2 });
  });

  it("add up: every selector is matched, missing or warned about", async () => {
    const result = await run(
      [
        `cy.get('[data-test="save"]')`,
        `cy.get('[data-test="gone"]')`,
        `cy.get('#gone-too')`,
        `cy.contains('Nowhere to be seen')`,
      ].join("\n"),
    );
    const { matched, selectors } = result.stats;
    const unfound = new Set(
      [...result.missing, ...result.warnings].map(
        (finding) => `${finding.kind} ${finding.selector}`,
      ),
    ).size;
    expect(matched.exact + matched.pattern + matched.loose + unfound).toBe(
      selectors,
    );
  });

  it("leave out the alternative of a list that was not needed", async () => {
    const result = await run(
      [
        `cy.get('[data-test="save"], [data-test="never-rendered"]')`,
        `cy.get('#gone, #gone-too')`,
      ].join("\n"),
    );
    expect(result.missing.map((finding) => finding.selector)).toEqual([
      "#gone",
      "#gone-too",
    ]);
    expect(result.stats).toMatchObject({
      selectors: 3,
      matched: { exact: 1, pattern: 0, loose: 0 },
      missing: 2,
    });
    expect(formatReport(result)).toContain(
      "3 selectors: 1 matched (1 exact, 0 pattern, 0 loose) · 2 missing",
    );
  });
});

describe("suggestions", () => {
  it("are not made for names too short to be a slip of the pen", async () => {
    const result = await check({
      cwd: project({
        "src/A.vue":
          '<template><i data-test="no" /><i data-test="abc" /><i data-test="login-button" /></template>',
        "cypress/e2e/a.cy.ts": [
          `cy.get('[data-test="ok"]')`,
          `cy.get('[data-test="xyz"]')`,
          `cy.get('[data-test="login-buton"]')`,
        ].join("\n"),
      }),
      cache: false,
    });
    expect(
      result.missing.map((finding) => [
        finding.selector,
        finding.suggestion?.value,
      ]),
    ).toEqual([
      ["ok", undefined],
      ["xyz", undefined],
      ["login-buton", "login-button"],
    ]);
  });
});

describe("a run that is cut short", () => {
  const facts = { uses: [], defs: [] } as unknown as TestFacts;
  const entry = (cwd: string, rel: string) => ({
    rel,
    abs: path.join(cwd, rel),
    mtime: 1,
    size: 1,
  });
  const open = (cwd: string) => Cache.open(cwd, "test", [], true);

  it("keeps what earlier runs learned about files it did not reach", () => {
    const cwd = project({ "node_modules/.keep": "" });
    const first = open(cwd);
    first.setTest(entry(cwd, "a"), facts);
    first.setTest(entry(cwd, "b"), facts);
    first.getTest(entry(cwd, "a"));
    first.getTest(entry(cwd, "b"));
    first.save();

    const cut = open(cwd);
    cut.getTest(entry(cwd, "a"));
    cut.touch();
    cut.save(false);
    expect(open(cwd).getTest(entry(cwd, "b"))).toBeDefined();

    // A run that got to the end knows the file is gone
    const whole = open(cwd);
    whole.getTest(entry(cwd, "a"));
    whole.save();
    expect(open(cwd).getTest(entry(cwd, "b"))).toBeUndefined();
  });

  it("leaves the next run less to do", async () => {
    const cwd = project({
      "node_modules/.keep": "",
      ...APP,
      "cypress/e2e/a.cy.ts": `cy.get('[data-test="save"]')`,
      "cypress/e2e/b.cy.ts": `cy.get('[data-test="cancel"]')`,
    });
    // Time runs out after the first few looks at the clock
    let looks = 0;
    const now = vi
      .spyOn(performance, "now")
      .mockImplementation(() => (looks++ < 3 ? 0 : 1e9));
    try {
      await expect(check({ cwd, maxTime: 1000 })).rejects.toBeInstanceOf(
        TimeBudgetError,
      );
    } finally {
      now.mockRestore();
    }
    const next = await check({ cwd });
    expect(next.stats.cacheHits).toBeGreaterThan(0);
    expect(next.ok).toBe(true);
  });
});
