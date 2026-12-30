import { describe, expect, it } from "vitest";
import { check, type CheckOptions } from "../src/index.js";
import { missing, project } from "./helpers.js";

const manifest = (dependencies: string[]) =>
  JSON.stringify({
    devDependencies: Object.fromEntries(
      dependencies.map((name) => [name, "*"]),
    ),
  });

const run = async (files: Record<string, string>, options: CheckOptions = {}) =>
  check({ cwd: project(files), cache: false, ...options });

describe("detecting the project", () => {
  const detected = async (
    dependencies: string[],
    files: Record<string, string>,
  ) =>
    (await run({ "package.json": manifest(dependencies), ...files })).detected;

  it("knows where each test framework keeps its tests", async () => {
    const source = { "src/App.vue": `<template><div /></template>` };
    expect(
      await detected(["vue", "testcafe"], {
        ...source,
        "tests/a.ts": `Selector('#x')`,
      }),
    ).toEqual({ tests: "testcafe", source: "vue" });
    expect(
      await detected(["vue", "nightwatch"], {
        ...source,
        "nightwatch/a.ts": `browser.click('#x')`,
      }),
    ).toEqual({ tests: "nightwatch", source: "vue" });
    expect(
      await detected(["vue", "puppeteer"], {
        ...source,
        "e2e/a.test.ts": `page.$('#x')`,
      }),
    ).toEqual({ tests: "puppeteer", source: "vue" });
    expect(
      await detected(["vue", "@vue/test-utils", "@testing-library/vue"], {
        ...source,
        "src/__tests__/App.spec.ts": `wrapper.find('#x')`,
      }),
    ).toEqual({ tests: "testing-library + vue-test-utils", source: "vue" });
    expect(
      await detected(["@angular/core", "karma"], {
        "src/app/app.html": `<div></div>`,
        "src/app/app.spec.ts": `fixture.debugElement.query(By.css('#x'))`,
      }),
    ).toEqual({ tests: "angular-testbed", source: "angular" });
  });

  it("knows where each frontend framework keeps its source", async () => {
    const tests = { "cypress/e2e/a.cy.ts": `cy.get('[data-test="x"]')` };
    const source = async (dependency: string, file: string) =>
      (
        await detected(["cypress", dependency], {
          ...tests,
          [file]: `<div data-test="x"></div>`,
        })
      ).source;
    expect(await source("svelte", "src/routes/+page.svelte")).toBe("svelte");
    expect(await source("solid-js", "src/App.tsx")).toBe("solid");
    expect(await source("astro", "src/pages/index.astro")).toBe("astro");
    expect(await source("@builder.io/qwik", "src/routes/index.tsx")).toBe(
      "qwik",
    );
    expect(await source("lit", "src/my-element.ts")).toBe("lit");
    expect(await source("@react-router/dev", "app/routes/home.tsx")).toBe(
      "react-router",
    );
    expect(await source("ember-source", "app/components/avatar.gjs")).toBe(
      "ember",
    );
    expect(await source("nuxt", "app/pages/index.vue")).toBe("nuxt");
  });

  it("reads specPattern from cypress.config", async () => {
    const result = await run({
      "cypress.config.ts": `
        import { defineConfig } from 'cypress'
        export default defineConfig({
          e2e: { baseUrl: 'http://localhost:3000', specPattern: 'specs/**/*.spec.{js,ts}' },
          component: { specPattern: ["components/**/*.cy.tsx"] },
        })
      `,
      "src/App.vue": `<template><div data-test="present" /></template>`,
      "specs/login/a.spec.ts": `cy.get('[data-test="gone-in-specs"]')`,
      "components/Button.cy.tsx": `cy.get('[data-test="gone-in-components"]')`,
    });
    expect(result.missing.map((finding) => finding.selector)).toEqual([
      "gone-in-components",
      "gone-in-specs",
    ]);
  });

  it("reads every attribute of a comma-separated testIdAttribute", async () => {
    expect(
      await missing({
        "package.json": manifest(["react", "@playwright/test"]),
        "playwright.config.ts": `export default { testDir: './pw', use: { testIdAttribute: 'data-pw, data-ti' } }`,
        "src/App.tsx": `export const App = () => <div data-pw="by-pw" data-ti="by-ti" />`,
        "pw/a.spec.ts": `
          page.getByTestId('by-pw'); page.getByTestId('by-ti'); page.getByTestId('gone')
          page.locator('[data-ti="gone-ti"]')
        `,
      }),
    ).toEqual(["gone", "gone-ti"]);
  });

  it("reads testIdAttribute from vitest's browser mode", async () => {
    expect(
      await missing({
        "package.json": manifest(["react", "@vitest/browser"]),
        "vitest.config.ts": `export default { test: { browser: { locators: { testIdAttribute: 'data-vt' } } } }`,
        "src/App.tsx": `export const App = () => <div data-vt="present" />`,
        "src/App.test.tsx": `
          page.getByTestId('present'); page.getByTestId('gone')
          page.elementLocator(el).getByTestId('gone-too')
        `,
      }),
    ).toEqual(["gone", "gone-too"]);
  });
});

describe("cypress commands", () => {
  const SRC = {
    "src/App.vue": `<template><div data-test="present" id="present-id" /></template>`,
  };

  it("follows Commands.addAll and Commands.addQuery", async () => {
    expect(
      await missing({
        ...SRC,
        "cypress/support/commands.ts": `
          Cypress.Commands.addAll({
            getBySel(name: string) { return cy.get(\`[data-test="\${name}"]\`) },
            getById: (id: string) => cy.get(\`#\${id}\`),
          })
          Cypress.Commands.addAll({ prevSubject: 'element' }, {
            findBySel(subject, name: string) { return cy.wrap(subject).find(\`[data-test="\${name}"]\`) },
          })
          Cypress.Commands.addQuery('getByTest', function (name: string) {
            const getFn = cy.now('get', \`[data-test="\${name}"]\`)
            return () => getFn()
          })
        `,
        "cypress/e2e/a.cy.ts": `
          cy.getBySel('present')
          cy.getBySel('gone-all')
          cy.getById('present-id')
          cy.getById('gone-id')
          cy.get('div').findBySel('gone-child')
          cy.getByTest('gone-query')
        `,
      }),
    ).toEqual(["#gone-id", "gone-all", "gone-child", "gone-query"]);
  });

  it("reads both selectors of the until traversals", async () => {
    expect(
      await missing({
        ...SRC,
        "cypress/e2e/a.cy.ts": `
          cy.get('#present-id').nextUntil('.gone-stop', '.gone-filter')
          cy.get('#present-id').parentsUntil('#gone-ancestor')
        `,
      }),
    ).toEqual(["#gone-ancestor", ".gone-filter", ".gone-stop"]);
  });
});

describe("testing library", () => {
  it("reads the test id after the container in standalone queries", async () => {
    expect(
      await missing(
        {
          "src/App.vue": `<template><div data-testid="present" /></template>`,
          "src/App.test.ts": `
            import { getByTestId, queryAllByTestId } from '@testing-library/dom'
            getByTestId(container, 'present')
            getByTestId(container, 'gone-standalone')
            queryAllByTestId(document.body, 'gone-all')
            screen.getByTestId('gone-screen', { exact: false })
            expect(container).toContainOneByTestId('gone-matcher')
          `,
        },
        { tests: ["src/**/*.test.ts"] },
      ),
    ).toEqual(["gone-all", "gone-matcher", "gone-screen", "gone-standalone"]);
  });
});

describe("nightwatch", () => {
  const files = (test: Record<string, string>) => ({
    "package.json": manifest(["vue", "nightwatch"]),
    "src/App.vue": `<template><main id="present" class="shown"><a>Home</a></main></template>`,
    ...test,
  });

  it("reads the selector its assertions take first", async () => {
    expect(
      await missing(
        files({
          "nightwatch/a.ts": `
            describe('app', function () {
              it('works', function (browser) {
                browser.assert.visible('#present')
                browser.assert.visible('#gone-visible', 'the panel shows')
                browser.assert.not.elementPresent('#gone-absent')
                browser.assert.hasClass('#present', 'shown')
                browser.assert.hasClass('#gone-owner', 'gone-class')
                browser.verify.textContains('#gone-text', 'Welcome back')
                browser.assert.attributeEquals('#gone-attr', 'name', 'gone-name')
                // Said of an element, there is no selector, only the class
                browser.element.find('#present').assert.hasClass('gone-on-element')
                browser.element.find('#present').assert.not.hasClass('never-there')
                browser.expect.element('#gone-expect').to.be.visible
                browser.expect.elements('.gone-many').count.to.equal(2)
                // Node's own assert is not a page
                assert.equal('#fff', colour)
              })
            })
          `,
        }),
      ),
    ).toEqual([
      "#gone-absent",
      "#gone-attr",
      "#gone-expect",
      "#gone-owner",
      "#gone-text",
      "#gone-visible",
      ".gone-class",
      ".gone-many",
      ".gone-on-element",
      '[name="gone-name"]',
    ]);
  });

  it("reads a selector that follows its locate strategy", async () => {
    expect(
      await missing(
        files({
          "nightwatch/a.ts": `
            module.exports = {
              works(browser) {
                browser.click('css selector', '#gone-css')
                browser.waitForElementVisible('xpath', '//*[@id="gone-xpath"]')
                browser.element('css selector', '#present')
                browser.findElement('id', 'gone-by-id')
                browser.click('link text', 'Home')
                browser.element('tag name', 'main')
              },
            }
          `,
        }),
      ),
    ).toEqual(["#gone-by-id", "#gone-css", "#gone-xpath"]);
  });

  it("reads the elements of a page object", async () => {
    expect(
      await missing(
        files({
          "nightwatch/page-objects/home.ts": `
            export default {
              url: '/',
              elements: {
                main: '#present',
                menu: '#gone-shorthand',
                search: { selector: 'input.gone-search' },
                submit: { selector: '//button[@id="gone-submit"]', locateStrategy: 'xpath' },
              },
              sections: {
                footer: {
                  selector: '#gone-footer',
                  elements: [{ legal: '.gone-legal' }],
                },
              },
            }
          `,
          "nightwatch/home.ts": `
            describe('home', function () {
              it('opens', function (browser) {
                const home = browser.page.home()
                home.navigate().click('@menu').assert.visible('@main')
              })
            })
          `,
        }),
      ),
    ).toEqual([
      "#gone-footer",
      "#gone-shorthand",
      "#gone-submit",
      ".gone-legal",
      ".gone-search",
    ]);
  });
});

describe("selenium", () => {
  it("reads a locator written as an object", async () => {
    expect(
      await missing({
        "package.json": manifest(["vue", "selenium-webdriver"]),
        "src/App.vue": `<template><main id="present" /></template>`,
        "test/a.test.ts": `
          await driver.findElement({ id: 'present' })
          await driver.findElement({ css: '#gone-css' })
          await driver.findElements({ className: 'gone-class' })
          await driver.wait(until.elementLocated({ xpath: '//*[@id="gone-xpath"]' }))
          await driver.findElement(locateWith({ name: 'gone-name' }).below({ id: 'gone-below' }))
          // An object with other keys is data, not a locator
          await api.findElement({ id: 'record-7', css: 'ignored' })
          const user = { id: 'user-7', name: 'Ada' }
        `,
      }),
    ).toEqual([
      "#gone-below",
      "#gone-css",
      "#gone-xpath",
      ".gone-class",
      '[name="gone-name"]',
    ]);
  });
});

describe("vue test utils", () => {
  it("reads a selector given in place of a component", async () => {
    expect(
      await missing({
        "package.json": manifest(["vue", "@vue/test-utils"]),
        "src/App.vue": `<template><main id="present" /></template>`,
        "tests/App.spec.ts": `
          const wrapper = mount(App)
          wrapper.findComponent('#present')
          wrapper.findComponent('.gone-component')
          wrapper.findAllComponents('.gone-components')
          wrapper.getComponent({ name: 'Child' })
          wrapper.findComponent(Child)
        `,
      }),
    ).toEqual([".gone-component", ".gone-components"]);
  });
});

describe("detox", () => {
  it("reads by.id() as the testID of a react native view", async () => {
    const result = await run({
      "package.json": manifest(["react-native", "react", "detox"]),
      "App.tsx": `
        export default function App() {
          return (
            <View testID="welcome">
              <Text>Welcome back</Text>
              <Pressable testID={\`row-\${id}\`} accessibilityLabel="Open settings" />
            </View>
          )
        }
      `,
      "e2e/starter.test.ts": `
        describe('app', () => {
          beforeAll(async () => {
            await device.launchApp()
          })

          it('shows the welcome screen', async () => {
            await expect(element(by.id('welcome'))).toBeVisible()
            await element(by.id('row-3')).tap()
            await element(by.label('Open settings')).tap()
            await expect(element(by.text('Welcome back'))).toBeVisible()
            await element(by.id('welcom')).tap()
            await expect(element(by.text('Welcome home'))).toBeVisible()
          })
        })
      `,
    });
    expect(result.detected).toEqual({
      tests: "detox",
      source: "react + react-native",
    });
    expect(result.missing.map((finding) => finding.selector)).toEqual([
      "welcom",
    ]);
    expect(result.warnings.map((finding) => finding.selector)).toEqual([
      '"Welcome home"',
    ]);
  });

  it("leaves by.id() a DOM id everywhere else", async () => {
    expect(
      await missing(
        {
          "package.json": manifest(["@angular/core", "protractor"]),
          "src/app.html": `<main id="present" data-testid="shared"></main>`,
          "e2e/a.e2e-spec.ts": `
            element(by.id('present')).click()
            element(by.id('shared')).click()
          `,
        },
        // Strictly: loosely, "shared" being written anywhere would do
        { strict: true },
      ),
    ).toEqual(["#shared"]);
  });
});
