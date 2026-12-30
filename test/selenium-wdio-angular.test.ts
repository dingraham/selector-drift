import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { check } from "../src/index.js";
import { missing, project } from "./helpers.js";

const fixture = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "fixtures/selenium-angular",
);

const SRC = {
  "src/app.component.html": `<div data-test="present"></div><div data-test="row-{{ id }}"></div>`,
};

describe("selenium + angular fixture", () => {
  it("reports exactly the planted drift", async () => {
    const result = await check({ cwd: fixture, cache: false });

    expect(result.detected).toEqual({ tests: "selenium", source: "angular" });
    expect(
      result.missing.map((f) => `${f.file}:${f.line} ${f.selector}`),
    ).toEqual([
      "test/dashboard.spec.ts:10 *drawer*",
      "test/dashboard.spec.ts:17 tab-billing",
      "test/login.spec.ts:9 login-submit-btn",
      "test/login.spec.ts:10 login-eror",
      "test/login.spec.ts:11 login-welcome",
      // Not only test attributes drift: a class and a field name
      "test/login.spec.ts:20 .form-hint",
      'test/login.spec.ts:21 [name="remember"]',
    ]);
    // Text that is written nowhere is reported, but doesn't fail the check on its own
    expect(
      result.warnings.map((f) => `${f.file}:${f.line} ${f.kind} ${f.selector}`),
    ).toEqual(['test/login.spec.ts:22 text "Forgot password?"']);
    expect(
      result.missing.find((f) => f.selector === "login-eror")?.suggestion,
    ).toEqual({
      value: "login-error",
      file: "src/app/login/login.html",
      line: 8,
    });
    expect(result.skipped.map((s) => s.code)).toEqual(["byTest(label)"]);
    expect(result.stats.matched).toEqual({ exact: 11, pattern: 4, loose: 1 });
  });
});

describe("xpath selectors", () => {
  it("reads attribute tests and string functions", async () => {
    expect(
      await missing({
        "package.json":
          '{"dependencies":{"@angular/core":"*"},"devDependencies":{"selenium-webdriver":"*"}}',
        ...SRC,
        "test/a.spec.ts": `
          By.xpath('//*[@data-test="present"]')
          By.xpath("//div[@data-test='gone']/span")
          By.xpath('//*[starts-with(@data-test, "row-")]')
          By.xpath('//*[starts-with(@data-test, "gone-")]')
          By.xpath('//*[contains(@data-test,"nowhere")]')
          By.xpath('//*[@data-test]')
          By.xpath('//*[@role="not-a-checked-attribute"]')
          const cell = (name: string) => By.xpath(\`//td[@data-test="\${name}-cell"]\`)
          cell('gone')
        `,
      }),
    ).toEqual(["*nowhere*", "gone", "gone-*", "gone-cell"]);
  });
});

describe("webdriverio", () => {
  it("checks $ selectors, page objects and custom commands", async () => {
    const result = await check({
      cache: false,
      cwd: project({
        "package.json":
          '{"dependencies":{"@angular/core":"*"},"devDependencies":{"@wdio/cli":"*"}}',
        ...SRC,
        "test/pageobjects/login.page.ts": `
          class LoginPage {
            get form() { return $('[data-test="present"]') }
            get submit() { return $('[data-test="gone-getter"]') }
            row(id: number) { return $(\`[data-test="row-\${id}"]\`) }
            field(name: string) { return this.form.$(\`[data-test="gone-\${name}"]\`) }
          }
          export default new LoginPage()
        `,
        "test/commands.ts": `
          browser.addCommand('byTest', async function (name: string) {
            return $(\`[data-test="\${name}"]\`)
          })
        `,
        "test/specs/login.e2e.ts": `
          import LoginPage from '../pageobjects/login.page'
          describe('login', () => {
            it('works', async () => {
              await $('[data-test="present"]').click()
              await $$('[data-test="gone-list"]')
              await LoginPage.row(3).click()
              await LoginPage.field('email').setValue('x')
              await browser.byTest('present')
              await browser.byTest('gone-command')
            })
          })
        `,
      }),
    });
    expect(result.detected.tests).toBe("webdriverio");
    expect(result.missing.map((f) => f.selector).sort()).toEqual([
      "gone-command",
      "gone-email",
      "gone-getter",
      "gone-list",
    ]);
  });
});

describe("test files in other languages", () => {
  const run = (files: Record<string, string>, options = {}) =>
    check({
      cache: false,
      cwd: project({ "package.json": "{}", ...SRC, ...files }),
      ...options,
    });

  it("reads selectors written out in Java", async () => {
    const result = await run(
      {
        "e2e/src/test/java/LoginTest.java": [
          "public class LoginTest {",
          "  @Test void signsIn() {",
          `    driver.findElement(By.cssSelector("[data-test='present']")).click();`,
          `    driver.findElement(By.cssSelector("[data-test=\\"gone-escaped\\"]")).click();`,
          `    driver.findElement(By.xpath("//*[@data-test='gone-xpath']"));`,
          `    driver.findElements(By.cssSelector("[data-test^='row-']"));`,
          `    driver.findElement(By.cssSelector(String.format("[data-test='gone-%s']", id)));`,
          `    driver.findElement(By.cssSelector("[data-test='" + id + "']"));`,
          `    // selector-drift-ignore`,
          `    driver.findElement(By.cssSelector("[data-test='ignored']"));`,
          `    page.getByTestId("gone-playwright");`,
          "  }",
          "}",
        ].join("\n"),
      },
      { tests: ["e2e/**/*.java"] },
    );
    expect(result.missing.map((f) => `${f.line} ${f.selector}`)).toEqual([
      "4 gone-escaped",
      "5 gone-xpath",
      "7 gone-*",
      "11 gone-playwright",
    ]);
    // The concatenated selector can't be read, and says so
    expect(result.skipped.map((s) => s.line)).toEqual([8]);
  });

  it("reads selectors written out in Python and C#", async () => {
    const result = await run(
      {
        "tests/test_login.py": [
          "def test_login(driver, page):",
          `    driver.find_element(By.CSS_SELECTOR, '[data-test="present"]')`,
          `    driver.find_element(By.CSS_SELECTOR, "[data-test='gone-py']")`,
          `    driver.find_element(By.CSS_SELECTOR, f"[data-test='{name}']")`,
          `    driver.find_element(By.XPATH, f"//*[@data-test='gone-{name}-row']")`,
          `    page.get_by_test_id("gone-pw-py")`,
          `    by_test("gone-helper")`,
        ].join("\n"),
        "tests/LoginTests.cs": [
          `driver.FindElement(By.CssSelector("[data-test='gone-cs']"));`,
          `await page.GetByTestId("present").ClickAsync();`,
          `await page.GetByTestId("gone-pw-cs").ClickAsync();`,
        ].join("\n"),
      },
      { tests: ["tests/**/*.{py,cs}"], helpers: ["by_test"] },
    );
    expect(result.missing.map((f) => f.selector).sort()).toEqual([
      "gone-*-row",
      "gone-cs",
      "gone-helper",
      "gone-pw-cs",
      "gone-pw-py",
      "gone-py",
    ]);
    expect(result.skipped).toHaveLength(1);
  });
});

describe("angular source", () => {
  const spec = (...ids: string[]) => ({
    "package.json":
      '{"dependencies":{"@angular/core":"*"},"devDependencies":{"cypress":"*"}}',
    "cypress/e2e/a.cy.ts": ids
      .map((id) => `cy.get('[data-test="${id}"]')`)
      .join("\n"),
  });

  it("reads template attributes in every form", async () => {
    expect(
      await missing(
        {
          "src/app/a.component.html": `
            <div data-test="static"></div>
            <div [attr.data-test]="'bound-literal'"></div>
            <div [attr.data-test]="open ? 'menu-open' : 'menu-closed'"></div>
            <div [attr.data-test]="'prefix-' + id"></div>
            <div attr.data-test="interp-{{ id }}"></div>
            <div data-test="{{ kind }}-plain-interp"></div>
            <app-child dataTest="input-static" [dataTest]="'input-bound'"></app-child>
            <div [attr.data-test]="id"></div>
          `,
          ...spec(
            "static",
            "bound-literal",
            "menu-open",
            "menu-closed",
            "prefix-7",
            "interp-7",
            "x-plain-interp",
            "input-static",
            "input-bound",
            "gone",
          ),
        },
        { strict: true },
      ),
    ).toEqual(["gone"]);
  });

  it("reads inline templates, host bindings and class fields", async () => {
    expect(
      await missing(
        {
          "src/app/b.component.ts": `
            @Component({
              selector: 'app-b',
              host: { '[attr.data-test]': "'from-host'", 'data-test': 'from-host-static' },
              template: \`
                <div data-test="inline-static"></div>
                <div [attr.data-test]="fixedId"></div>
                <div [attr.data-test]="inputId + '-panel'"></div>
              \`,
            })
            export class BComponent {
              readonly fixedId = 'from-readonly-field'
              @Input() inputId = 'default'
              @HostBinding('attr.data-test') hostId = 'from-host-binding'
            }
          `,
          ...spec(
            "inline-static",
            "from-readonly-field",
            "default-panel",
            "orders-panel",
            "from-host",
            "from-host-static",
            "from-host-binding",
            "gone",
          ),
        },
        { strict: true },
      ),
    ).toEqual(["gone"]);
  });

  it("matches values composed across nested and shared components", async () => {
    expect(
      await missing(
        {
          "src/app/card.component.html": `<section [attr.data-test]="dataTest + '-card'"><ng-content /></section>`,
          "src/app/page.component.html": `<app-card dataTest="orders"><app-card dataTest="totals" /></app-card>`,
          "src/app/page.component.spec.ts": `By.css('[data-test="only-in-unit-test"]')`,
          ...spec(
            "orders-card",
            "totals-card",
            "orders",
            "orders-panel",
            "only-in-unit-test",
          ),
        },
        { strict: true },
      ),
    ).toEqual(["only-in-unit-test", "orders-panel"]);
  });
});
