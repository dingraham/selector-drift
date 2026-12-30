import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { main } from "../src/cli.js";
import { check, formatReport } from "../src/index.js";

const fixture = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures/cypress-vue",
);

describe("cypress + vue fixture", () => {
  it("reports exactly the planted drift", async () => {
    const result = await check({ cwd: fixture, cache: false });

    expect(result.detected).toEqual({ tests: "cypress", source: "vue" });
    expect(result.ok).toBe(false);
    expect(
      result.missing.map((f) => `${f.file}:${f.line} ${f.selector}`),
    ).toEqual([
      "cypress/e2e/dashboard.cy.ts:23 *-drawer",
      "cypress/e2e/dashboard.cy.ts:29 status-archived",
      "cypress/e2e/dashboard.cy.ts:35 tab-billing",
      "cypress/e2e/dashboard.cy.ts:37 tab-profile",
      "cypress/e2e/login.cy.ts:12 login-submit-btn",
      "cypress/e2e/login.cy.ts:16 login-pasword",
      "cypress/e2e/login.cy.ts:18 login-remember",
      "cypress/e2e/login.cy.ts:22 legacy-banner",
      // Not only test attributes drift: a class, a field name and an id
      "cypress/e2e/navigation.cy.ts:11 .nav-item--pinned",
      'cypress/e2e/navigation.cy.ts:19 [name="scope"]',
      "cypress/e2e/navigation.cy.ts:20 #search-results",
    ]);
    // Text that is written nowhere is reported, but doesn't fail the check on its own
    expect(
      result.warnings.map((f) => `${f.file}:${f.line} ${f.kind} ${f.selector}`),
    ).toEqual(['cypress/e2e/navigation.cy.ts:13 text "Sign up"']);
  });

  it("suggests the closest real attribute and where it lives", async () => {
    const result = await check({ cwd: fixture, cache: false });
    const finding = result.missing.find(
      (f) => f.selector === "login-submit-btn",
    );
    expect(finding?.suggestion).toEqual({
      value: "login-submit-button",
      file: "src/components/LoginForm.vue",
      line: 9,
    });
  });

  it("makes its blind spots visible", async () => {
    const result = await check({ cwd: fixture, cache: false });
    expect(result.skipped.map((s) => s.code)).toEqual(["el(item.selector)"]);
    expect(result.vacuousPatterns).toEqual(["*-*"]);
    // Counted once for each selector, however often it is used
    expect(result.stats.matched).toEqual({ exact: 13, pattern: 5, loose: 1 });
  });

  it("strict mode rejects values that are not written on a test attribute", async () => {
    const result = await check({ cwd: fixture, cache: false, strict: true });
    // NavMenu builds `menu-item-*` in script and binds a variable, so strict can't see it
    expect(result.missing.map((f) => f.selector)).toContain("menu-item-home");
    expect(result.stats.matched.loose).toBe(0);
  });

  it("prints an actionable report", async () => {
    const report = formatReport(await check({ cwd: fixture, cache: false }), {
      verbose: true,
    });
    expect(report).toContain(
      "11 selectors used in tests but not found in source",
    );
    expect(report).toContain("cypress/e2e/login.cy.ts:12:5");
    expect(report).toContain(
      'did you mean "login-submit-button"? (src/components/LoginForm.vue:9)',
    );
    expect(report).toContain("Skipped (1)");
  });

  it("exits 1 from the CLI and emits JSON on request", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    try {
      expect(await main(["--cwd", fixture, "--no-cache", "--json"])).toBe(1);
      const output = JSON.parse(log.mock.calls[0]![0] as string);
      expect(output.stats.missing).toBe(11);
      expect(output.missing[0]).toMatchObject({
        file: "cypress/e2e/dashboard.cy.ts",
        selector: "*-drawer",
      });
    } finally {
      log.mockRestore();
    }
  });
});
