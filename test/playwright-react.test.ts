import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { check } from "../src/index.js";
import { missing, project } from "./helpers.js";

const fixture = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures/playwright-react",
);

const PLAYWRIGHT_REACT =
  '{"dependencies":{"react":"*"},"devDependencies":{"@playwright/test":"*"}}';

describe("playwright + react fixture", () => {
  it("reports exactly the planted drift", async () => {
    const result = await check({ cwd: fixture, cache: false });

    expect(result.detected).toEqual({ tests: "playwright", source: "react" });
    expect(
      result.missing.map((f) => `${f.file}:${f.line} ${f.selector}`),
    ).toEqual([
      "e2e/filters.spec.ts:8 .done",
      "e2e/todo.spec.ts:10 add-todo-btn",
      "e2e/todo.spec.ts:13 status-archived",
      "e2e/todo.spec.ts:20 filter-completed",
      "e2e/todo.spec.ts:25 sidebar",
      "e2e/todo.spec.ts:27 promo-banner",
    ]);
    expect(
      result.missing.find((f) => f.selector === "add-todo-btn")?.suggestion,
    ).toEqual({ value: "add-todo", file: "src/App.tsx", line: 15 });
    expect(
      result.warnings.map((f) => `${f.file}:${f.line} ${f.selector}`),
    ).toEqual(['e2e/filters.spec.ts:9 "Archive all"']);
    expect(result.skipped).toEqual([]);
    // `TEST_IDS.footer` and `TEST_IDS.clear` are followed into the file that declares them
    expect(result.stats.matched).toEqual({ exact: 13, pattern: 4, loose: 1 });
  });
});

describe("playwright", () => {
  const SRC = {
    "package.json": PLAYWRIGHT_REACT,
    "src/App.tsx": `export const App = () => <div data-testid="present" />`,
  };

  it("checks getByTestId, locators and page-object methods", async () => {
    expect(
      await missing({
        ...SRC,
        "tests/pages/Page.ts": `
          export class AppPage {
            constructor(private page) {
              this.header = page.getByTestId('gone-field')
            }
            row(id: string) { return this.page.getByTestId(\`gone-row-\${id}\`) }
            cell(id: string) { return this.row(id).locator('[data-testid="gone-cell"]') }
          }
          export const banner = (page, kind: string) => page.getByTestId(\`gone-\${kind}-banner\`)
        `,
        "tests/a.spec.ts": `
          import { test, expect } from '@playwright/test'
          import { AppPage, banner } from './pages/Page'
          test('x', async ({ page }) => {
            const app = new AppPage(page)
            await page.getByTestId('present').click()
            await page.getByTestId('gone').click()
            await page.locator('[data-testid="gone-locator"]').click()
            await page.click('[data-testid=gone-click]')
            await expect(page.getByRole('button').filter({ has: page.getByTestId('gone-nested') })).toBeVisible()
            await app.row('7').click()
            await banner(page, 'promo').click()
          })
        `,
      }),
    ).toEqual([
      "gone",
      "gone-cell",
      "gone-click",
      "gone-field",
      "gone-locator",
      "gone-nested",
      "gone-promo-banner",
      "gone-row-7",
    ]);
  });

  it("reads testDir and testIdAttribute from playwright.config", async () => {
    const result = await check({
      cache: false,
      cwd: project({
        "package.json": PLAYWRIGHT_REACT,
        "playwright.config.ts": `
          import { defineConfig } from '@playwright/test'
          export default defineConfig({ testDir: './specs/browser', use: { testIdAttribute: 'data-pw' } })
        `,
        "src/App.tsx": `export const App = () => <div data-pw="present" />`,
        "specs/browser/a.spec.ts": `
          page.getByTestId('present')
          page.getByTestId('gone')
          page.locator('[data-pw="gone-locator"]')
        `,
        // Not under testDir, so not a test file
        "tests/old.spec.ts": `page.getByTestId('not-checked')`,
      }),
    });
    expect(result.stats.testFiles).toBe(1);
    expect(result.missing.map((f) => f.selector)).toEqual([
      "gone",
      "gone-locator",
    ]);
  });

  it("covers Cypress and Playwright in the same project", async () => {
    const result = await check({
      cache: false,
      cwd: project({
        "package.json":
          '{"dependencies":{"vue":"*","react":"*"},"devDependencies":{"cypress":"*","@playwright/test":"*"}}',
        "src/A.vue": `<template><div data-test="from-vue" /></template>`,
        "src/B.tsx": `export const B = () => <div data-testid="from-react" />`,
        "cypress/e2e/a.cy.ts": `cy.get('[data-test="from-vue"]'); cy.get('[data-test="gone-cy"]')`,
        "e2e/b.spec.ts": `page.getByTestId('from-react'); page.getByTestId('gone-pw')`,
      }),
    });
    expect(result.detected).toEqual({
      tests: "cypress + playwright",
      source: "vue + react",
    });
    expect(result.missing.map((f) => f.selector)).toEqual([
      "gone-cy",
      "gone-pw",
    ]);
  });

  it("lets a configured helper override a built-in one", async () => {
    expect(
      await missing(
        {
          ...SRC,
          "tests/a.spec.ts": `getByTestId(container, 'present'); getByTestId(container, 'gone')`,
        },
        { helpers: [{ name: "getByTestId", arg: 1 }] },
      ),
    ).toEqual(["gone"]);
  });
});

describe("react source", () => {
  const spec = (...ids: string[]) => ({
    "package.json": PLAYWRIGHT_REACT,
    "tests/a.spec.ts": ids.map((id) => `page.getByTestId('${id}')`).join("\n"),
  });

  it("reads JSX attributes in every form", async () => {
    expect(
      await missing(
        {
          "src/A.tsx": `
            const LOCAL = 'from-constant'
            const computed = \`\${kind}-computed\`
            export function A({ id, open, testId }) {
              const props = { 'data-testid': 'from-object' }
              return (
                <div data-testid="static">
                  <span data-testid={'braced'} />
                  <span data-testid={\`row-\${id}\`} />
                  <span data-testid={open ? 'menu-open' : 'menu-closed'} />
                  <span data-testid={'prefix-' + id} />
                  <span data-testid={LOCAL} />
                  <span data-testid={computed} />
                  <span data-testid={testId} />
                  <Child testId="child-prop" dataTestId="camel-prop" {...props} />
                  <Other render={() => ({ a: { b: 1 } })} data-testid={fn({ x: 1 })} />
                </div>
              )
            }
          `,
          ...spec(
            "static",
            "braced",
            "row-9",
            "menu-open",
            "menu-closed",
            "prefix-1",
            "from-constant",
            "x-computed",
            "child-prop",
            "camel-prop",
            "from-object",
            "gone",
          ),
        },
        { strict: true },
      ),
    ).toEqual(["gone"]);
  });

  it("does not take part of an expression for a constant", async () => {
    expect(
      await missing(
        {
          "src/A.tsx": `
            const partial = 'only' + suffix
            const upper = 'shout'.toUpperCase()
            export const A = () => <><i data-testid={partial} /><i data-testid={upper} /></>
          `,
          ...spec("only", "shout"),
        },
        { strict: true },
      ),
    ).toEqual(["only", "shout"]);
  });

  it("matches values composed across nested and shared components", async () => {
    expect(
      await missing(
        {
          "src/Card.tsx": `export const Card = ({ testId, children }) => <div data-testid={\`\${testId}-card\`}>{children}</div>`,
          "src/Page.tsx": `export const Page = () => <Card testId="orders"><Card testId="totals" /></Card>`,
          ...spec("orders-card", "totals-card", "orders", "orders-panel"),
        },
        { strict: true },
      ),
    ).toEqual(["orders-panel"]);
  });

  it("looks in app/, pages/ and components/ for Next.js projects", async () => {
    const result = await check({
      cache: false,
      cwd: project({
        "package.json":
          '{"dependencies":{"next":"*","react":"*"},"devDependencies":{"@playwright/test":"*"}}',
        "app/page.tsx": `export default () => <main data-testid="home" />`,
        "components/Nav.tsx": `export const Nav = () => <nav data-testid="nav" />`,
        "tests/a.spec.ts": `page.getByTestId('home'); page.getByTestId('nav'); page.getByTestId('gone')`,
      }),
    });
    expect(result.detected.source).toBe("react + next");
    expect(result.stats.sourceFiles).toBe(2);
    expect(result.missing.map((f) => f.selector)).toEqual(["gone"]);
  });
});

describe("project layout", () => {
  it("can check tests against source in a sibling directory", async () => {
    const root = project({
      "frontend/src/A.vue": `<template><div data-test="present" /></template>`,
      "e2e-tests/package.json": '{"devDependencies":{"cypress":"*"}}',
      "e2e-tests/cypress/e2e/a.cy.ts": `cy.get('[data-test="present"]'); cy.get('[data-test="gone"]')`,
    });
    const result = await check({
      cache: false,
      cwd: path.join(root, "e2e-tests"),
      source: ["../frontend/src/**/*.vue"],
    });
    expect(result.stats.sourceFiles).toBe(1);
    expect(result.missing.map((f) => f.selector)).toEqual(["gone"]);
  });
});
