import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { main } from "../src/cli.js";
import { check, formatReport, type CheckOptions } from "../src/index.js";
import { EL, project } from "./helpers.js";

const fixtures = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures",
);

/** Runs the check on a throwaway project and returns the unused attribute values. */
async function unused(
  files: Record<string, string>,
  options: CheckOptions = {},
) {
  const result = await check({ cwd: project(files), cache: false, ...options });
  return result.unused.map((attribute) => attribute.value);
}

const spec = (...selectors: string[]) => ({
  "cypress/support/el.ts": EL,
  "cypress/e2e/a.cy.ts": `import { el } from '../support/el'\n${selectors.map((s) => `el('${s}')`).join("\n")}\n`,
});

describe("unused attributes in the fixtures", () => {
  const run = async (name: string) => {
    const result = await check({
      cwd: path.join(fixtures, name),
      cache: false,
    });
    return result.unused.map((a) => `${a.file}:${a.line} ${a.value}`);
  };

  it("cypress + vue", async () => {
    // The other half of the planted rename: the test still asks for login-submit-btn
    expect(await run("cypress-vue")).toEqual([
      "src/components/LoginForm.vue:9 login-submit-button",
    ]);
  });

  it("playwright + react", async () => {
    expect(await run("playwright-react")).toEqual([
      "src/components/Filters.tsx:2 filter-all",
      "src/components/TodoItem.tsx:4 todo-toggle",
      "src/components/TodoItem.tsx:5 status-pending",
    ]);
  });

  it("selenium + angular", async () => {
    expect(await run("selenium-angular")).toEqual([
      "src/app/dashboard/dashboard.component.html:5 status-inactive",
      "src/app/dashboard/dashboard.component.ts:10 tab-settings",
      "src/app/login/login.component.html:4 login-submit-button",
      "src/app/login/login.component.html:5 login-error",
      "src/app/shared/card.component.ts:8 *-card-title",
    ]);
  });
});

describe("what counts as used", () => {
  it("a selector that names the value, or a wildcard that covers it", async () => {
    expect(
      await unused({
        "src/A.vue": `<template>
          <div data-test="named" />
          <div data-test="row-1" /><div data-test="row-2" />
          <div data-test="nobody-asks" />
        </template>`,
        "cypress/e2e/a.cy.ts": `
          cy.get('[data-test="named"]')
          cy.get('[data-test^="row-"]')
        `,
      }),
    ).toEqual(["nobody-asks"]);
  });

  it("the variable part of a composed attribute", async () => {
    expect(
      await unused({
        "src/Card.vue":
          '<template><div :data-test="`${dataTest}-card`"><b :data-test="`${dataTest}-card-footer`" /></div></template>',
        "src/Page.vue":
          '<template><Card data-test="orders" /><Card data-test="totals" /></template>',
        ...spec("orders-card"),
      }),
      // `orders` is used through orders-card; nothing asks for totals-card or any footer
    ).toEqual(["*-card-footer", "totals"]);
  });

  it("nothing is unused when every attribute is selected", async () => {
    const result = await check({
      cache: false,
      cwd: project({
        "src/A.vue":
          '<template><div data-test="a" /><i data-test="b" /></template>',
        ...spec("a", "b"),
      }),
    });
    expect(result.unused).toEqual([]);
    expect(formatReport(result)).not.toContain("not selected by any test");
  });

  it("strings that are not on a test attribute are never reported", async () => {
    expect(
      await unused({
        "src/ids.ts": `export const A = 'just-a-string'\nexport const B = \`key-\${n}\``,
        "src/A.vue":
          '<template><div class="some-class" data-test="real" /></template>',
        ...spec("real"),
      }),
    ).toEqual([]);
  });
});

describe("keeping attributes out of the report", () => {
  const files = {
    "src/A.vue": `<template>
      <div data-test="used" />
      <!-- selector-check-ignore: used by the analytics script -->
      <div data-test="analytics-hook" />
      <div data-test="legacy-banner" />
      <div data-test="plain-unused" />
    </template>`,
    "src/B.tsx": `export const B = () => (
      <>
        {/* selector-check-ignore */}
        <div data-testid="jsx-ignored" />
        <div data-testid={\`\${id}-ignored-pattern\`} /> {/* selector-check-ignore */}
      </>
    )`,
    ...spec("used"),
  };

  it("selector-check-ignore in source, and the ignore option", async () => {
    expect(await unused(files, { ignore: ["legacy-*"] })).toEqual([
      "plain-unused",
    ]);
  });

  it("extraPatterns are declarations, not findings", async () => {
    expect(
      await unused(files, {
        ignore: ["legacy-*"],
        extraPatterns: ["third-party", "vendor-*"],
      }),
    ).toEqual(["plain-unused"]);
  });
});

describe("modes", () => {
  const files = {
    "src/A.vue":
      '<template><div data-test="used" /><div data-test="spare" /></template>',
    ...spec("used"),
  };

  it("warn (default): reported, does not fail", async () => {
    const result = await check({ cwd: project(files), cache: false });
    expect(result).toMatchObject({ ok: true, unusedMode: "warn" });
    expect(result.stats.unused).toBe(1);

    const brief = formatReport(result);
    expect(brief).toContain("✔ All 1 selector found in source");
    expect(brief).toContain(
      "1 test attribute in source not selected by any test (--verbose to list)",
    );
    expect(brief).not.toContain("src/A.vue:1");

    const verbose = formatReport(result, { verbose: true });
    expect(verbose).toMatch(/src\/A\.vue:1\s+spare/);
  });

  it("error: listed and fails", async () => {
    const result = await check({
      cwd: project(files),
      cache: false,
      unused: "error",
    });
    expect(result.ok).toBe(false);
    expect(formatReport(result)).toMatch(
      /✖ 1 test attribute in source not selected by any test\n\n\s+src\/A\.vue:1\s+spare/,
    );
  });

  it("off: not computed", async () => {
    const result = await check({
      cwd: project(files),
      cache: false,
      unused: "off",
    });
    expect(result).toMatchObject({ ok: true, unused: [] });
    expect(formatReport(result, { verbose: true })).not.toContain(
      "not selected by any test",
    );
  });

  it("says so when unresolved selectors make the list uncertain", async () => {
    const result = await check({
      cache: false,
      cwd: project({
        "src/A.vue": files["src/A.vue"],
        "cypress/support/el.ts": EL,
        "cypress/e2e/a.cy.ts": `import { el } from '../support/el'\nel('used')\nel(window.name)\n`,
      }),
    });
    expect(formatReport(result, { verbose: true })).toContain(
      "1 selector could not be resolved, so some of these may be in use.",
    );
  });

  it("is controlled from the CLI and the config file", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const cwd = project(files);
      expect(await main(["--cwd", cwd, "--no-cache"])).toBe(0);
      expect(
        await main(["--cwd", cwd, "--no-cache", "--unused", "error"]),
      ).toBe(1);
      expect(await main(["--cwd", cwd, "--no-cache", "--unused", "off"])).toBe(
        0,
      );
      expect(await main(["--cwd", cwd, "--no-cache", "--unused", "nope"])).toBe(
        2,
      );
      expect(error.mock.calls.at(-1)![0]).toContain('"unused" must be');

      const configured = project({
        ...files,
        "selector-check.config.json": '{"unused":"error"}',
      });
      expect(await main(["--cwd", configured, "--no-cache"])).toBe(1);
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
  });
});
