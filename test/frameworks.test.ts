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

describe("a test id attribute set by a call", () => {
  const SRC = `export const App = () => <div data-own="present" />`;
  const TEST = `screen.getByTestId('present'); screen.getByTestId('gone')`;

  it("is read from the setup file a jest config names", async () => {
    expect(
      await missing({
        "package.json": manifest(["react", "jest", "@testing-library/react"]),
        "jest.config.js": `module.exports = { setupFilesAfterEnv: ['<rootDir>/config/testing'] }`,
        "config/testing.ts": `
          import { configure } from '@testing-library/react'
          configure({ testIdAttribute: 'data-own' })
        `,
        "src/App.tsx": SRC,
        "src/App.test.tsx": TEST,
      }),
    ).toEqual(["gone"]);
  });

  it("is read from the jest key of package.json", async () => {
    expect(
      await missing({
        "package.json": JSON.stringify({
          devDependencies: {
            react: "*",
            jest: "*",
            "@testing-library/dom": "*",
          },
          jest: { setupFiles: ["./scripts/env.js"] },
        }),
        "scripts/env.js": `require('@testing-library/dom').configure({ testIdAttribute: "data-own" })`,
        "src/App.tsx": SRC,
        "src/App.test.tsx": TEST,
      }),
    ).toEqual(["gone"]);
  });

  it("is read from a setup file found by its name", async () => {
    expect(
      await missing({
        "package.json": manifest(["react", "vitest", "@testing-library/react"]),
        "src/setupTests.ts": `configure({ testIdAttribute: 'data-own' })`,
        "src/App.tsx": SRC,
        "src/App.test.tsx": TEST,
      }),
    ).toEqual(["gone"]);
  });

  it("is read from cypress's support files", async () => {
    expect(
      await missing({
        "package.json": manifest([
          "react",
          "cypress",
          "@testing-library/cypress",
        ]),
        "cypress/support/commands.ts": `
          import { configure } from '@testing-library/cypress'
          configure({ testIdAttribute: 'data-own' })
        `,
        "src/App.tsx": SRC,
        "cypress/e2e/a.cy.ts": `cy.findByTestId('present'); cy.findByTestId('gone')`,
      }),
    ).toEqual(["gone"]);
  });

  it("is read from playwright's selectors.setTestIdAttribute()", async () => {
    expect(
      await missing({
        "package.json": manifest(["react", "playwright", "jest"]),
        "jest.setup.js": `
          const { selectors } = require('playwright')
          selectors.setTestIdAttribute('data-own')
        `,
        "src/App.tsx": SRC,
        "tests/a.test.js": `page.getByTestId('present'); page.getByTestId('gone')`,
      }),
    ).toEqual(["gone"]);
  });

  it("gives way to attributes set in the config", async () => {
    expect(
      await missing(
        {
          "package.json": manifest([
            "react",
            "vitest",
            "@testing-library/react",
          ]),
          "src/setupTests.ts": `configure({ testIdAttribute: 'data-own' })`,
          "src/App.tsx": SRC,
          "src/App.test.tsx": TEST,
        },
        // Strictly: loosely, "present" being written anywhere would do
        { attributes: ["data-other"], strict: true },
      ),
    ).toEqual(["gone", "present"]);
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

  it("reads the classes and attributes a wrapper is asserted to have", async () => {
    expect(
      await missing({
        "package.json": manifest(["vue", "@vue/test-utils"]),
        "src/App.vue": `<template><main class="shown"><input name="email" /></main></template>`,
        "tests/App.spec.ts": `
          const wrapper = mount(App)
          expect(wrapper.classes()).toContain('shown')
          expect(wrapper.classes()).toContain('gone-class')
          expect(wrapper.classes()).not.toContain('never-there')
          expect(wrapper.find('input').attributes('name')).toBe('email')
          expect(wrapper.find('input').attributes('name')).toBe('gone-name')
          expect(wrapper.attributes('href')).toBe('/not-checked')
          expect(wrapper.text()).toContain('not.a.class')
          expect(names).toContain('not-a-class')
        `,
      }),
    ).toEqual([".gone-class", '[name="gone-name"]']);
  });

  it("only takes classes() and attributes() for a wrapper's where the file says so", async () => {
    const files = {
      "package.json": manifest(["vue", "@vue/test-utils"]),
      "src/App.vue": `<template><main class="shown" /></template>`,
    };
    // A unit test of something else that has classes and attributes of its own
    expect(
      await missing({
        ...files,
        "tests/course.spec.ts": `
          expect(course.classes()).toContain('biology')
          expect(node.attributes('id')).toBe('n-1')
          expect(node.attributes('name')).toBe('root')
        `,
      }),
    ).toEqual([]);
    // Whatever the wrapper is called, once the file imports Vue Test Utils
    expect(
      await missing({
        ...files,
        "tests/App.spec.ts": `
          import { shallowMount } from '@vue/test-utils'
          const view = shallowMount(App)
          expect(view.classes()).toContain('shown')
          expect(view.classes()).toContain('gone-class')
        `,
      }),
    ).toEqual([".gone-class"]);
  });
});

describe("assertions on the dom", () => {
  it("reads class lists and attributes compared by value", async () => {
    expect(
      await missing({
        "package.json": manifest(["@angular/core", "@angular/build"]),
        "src/app/app.html": `<main class="shown"><input name="email" /></main>`,
        "src/app/app.spec.ts": `
          const el: HTMLElement = fixture.nativeElement
          expect(el.classList).toContain('shown')
          expect(el.classList).toContain('gone-in-list')
          expect(el.className).toContain('gone-in-name')
          expect(el.classList.contains('gone-contained')).toBe(true)
          expect(el.classList.contains('never-there')).toBe(false)
          expect(el.classList).not.toContain('nor-this')
          expect(el.querySelector('input')!.getAttribute('name')).toBe('gone-name')
          expect(el.getAttribute('aria-label')).toBe('Not checked')
          expect(user.id).toBe('not-an-id')
        `,
      }),
    ).toEqual([
      ".gone-contained",
      ".gone-in-list",
      ".gone-in-name",
      '[name="gone-name"]',
    ]);
  });

  it("takes className and getAttribute() for an element's only in a test of a page", async () => {
    const files = (test: string) => ({
      "package.json": manifest(["react", "@testing-library/react"]),
      "src/App.tsx": `export const App = () => <main className="shown" />`,
      "src/thing.test.ts": test,
    });
    // A syntax tree, an XML document and a token have these names too
    expect(
      await missing(
        files(`
          import { parse } from './parser'
          const node = parse('<root name="a"/>')
          expect(node.getAttribute('name')).toBe('root')
          expect(token.className).toContain('Bearer')
          expect(highlight('let').className).toContain('keyword')
        `),
      ),
    ).toEqual([]);
    // What is rendered, queried or driven is a page, whichever library does it
    const tests = [
      `import { render } from '@testing-library/react'`,
      `const { JSDOM } = require('jsdom')`,
      `import { chromium } from 'playwright-core'`,
      `const el = document.body.firstElementChild`,
      `const el = host.querySelector('main')`,
      `const el = mount(App)`,
      `cy.get('main').then(([el]) => {})`,
    ];
    for (const line of tests) {
      expect(
        await missing(
          files(`
            ${line}
            expect(el.className).toContain('shown')
            expect(el.className).toContain('gone-class')
            expect(el.getAttribute('name')).toBe('gone-name')
          `),
        ),
        line,
      ).toEqual([".gone-class", '[name="gone-name"]']);
    }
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

describe("parameterised tests", () => {
  const SRC = {
    "package.json": manifest(["react", "vitest", "@testing-library/react"]),
    "src/App.tsx": `export const App = () => <div data-testid="present" />`,
  };
  const result = (test: string) =>
    run({ ...SRC, "src/App.test.tsx": test }, { strict: true });

  it("reads the rows of each() tables, whichever way they are written", async () => {
    const { missing, skipped } = await result(`
      it.each(['present', 'gone-scalar'])('renders %s', (id) => {
        screen.getByTestId(id)
      })
      test.each([
        { id: 'present', label: 'Shown' },
        { id: 'gone-object', label: 'Hidden' },
      ])('renders $id', ({ id }) => {
        screen.getByTestId(id)
      })
      // A row that is an array is spread over the parameters: only the first is a test id
      describe.each([
        ['present', 'label-one'],
        ['gone-tuple', 'label-two'],
      ])('%s', (id, label) => {
        it('renders', () => {
          screen.getByTestId(id)
        })
      })
      it.each\`
        id              | count
        \${'present'}     | \${1}
        \${'gone-tagged'} | \${2}
      \`('renders $id', ({ id }) => {
        screen.getByTestId(id)
      })
      const CASES = ['present', 'gone-declared'] as const
      test.concurrent.each(CASES)('renders %s', async (id) => {
        screen.getByTestId(id)
      })
      test.for([{ id: 'gone-for' }])('renders $id', ({ id }) => {
        screen.getByTestId(id)
      })
    `);
    expect(missing.map((finding) => finding.selector)).toEqual([
      "gone-scalar",
      "gone-object",
      "gone-tuple",
      "gone-tagged",
      "gone-declared",
      "gone-for",
    ]);
    expect(skipped).toEqual([]);
  });

  it("skips a table whose shape it cannot see, without guessing", async () => {
    const { missing, skipped } = await result(`
      import { ROWS } from './rows'
      it.each(ROWS)('renders %s', (id) => {
        screen.getByTestId(id)
      })
      test.for([['present', 'label'], ['gone-by-index', 'label']])('renders %s', (row) => {
        screen.getByTestId(row[0])
      })
    `);
    // A row that is written out is read by position; `label` is not taken for a test id
    expect(missing.map((finding) => finding.selector)).toEqual([
      "gone-by-index",
    ]);
    expect(skipped.map((site) => site.code)).toEqual(["getByTestId(id)"]);
  });

  it("reads rows that are spread in or given by name, cell by cell", async () => {
    const { missing, skipped } = await result(`
      const BASE = [['present', 'Present label'], ['gone-in-base', 'Base label']]
      it.each([...BASE, ['gone-added', 'Added label']])('%s', (id, label) => {
        screen.getByTestId(id)
      })
      const SHOWN = ['present', 'Shown label']
      const HIDDEN = ['gone-by-name', 'Hidden label']
      it.each([SHOWN, HIDDEN])('%s', (id, label) => {
        screen.getByTestId(id)
      })
      // A row that is one value is the one argument; the next row is still read by cell
      it.each(['present', ['gone-mixed', 'Mixed label']])('%s', (id, label) => {
        screen.getByTestId(id)
      })
      // Past something spread into a row, where each cell sits is not known
      it.each([['Row label', ...rest, 'present']])('%s', (label, id) => {
        screen.getByTestId(id)
      })
    `);
    // The labels are never taken for test ids
    expect(missing.map((finding) => finding.selector)).toEqual([
      "gone-in-base",
      "gone-added",
      "gone-by-name",
      "gone-mixed",
    ]);
    expect(skipped.map((site) => site.line)).toEqual([17]);
  });

  it("skips a table with a row it cannot see, without guessing", async () => {
    const { missing, skipped } = await result(`
      import { SAVE, MORE } from './rows'
      it.each([SAVE, ['gone-beside-import', 'Label']])('%s', (id) => {
        screen.getByTestId(id)
      })
      it.each([...MORE, ['gone-beside-spread', 'Label']])('%s', (id) => {
        screen.getByTestId(id)
      })
    `);
    expect(missing).toEqual([]);
    expect(skipped.map((site) => site.line)).toEqual([4, 7]);
  });

  it("does not take a table for another of the same name", async () => {
    const { missing, skipped } = await result(`
      const cases = ['gone-outer']
      function shared(cases) {
        it.each(cases)('%s', (id) => {
          screen.getByTestId(id)
        })
      }
      for (const cases of [['present']]) {
        it.each(cases)('%s', (id) => {
          screen.getByTestId(id)
        })
      }
      function destructured({ cases }) {
        it.each(cases)('%s', (id) => {
          screen.getByTestId(id)
        })
      }
      it.each(cases)('%s', (id) => {
        screen.getByTestId(id)
      })
    `);
    // Only the last one is the table at the top: the others are unknown, and say so
    expect(missing.map((finding) => finding.line)).toEqual([19]);
    expect(skipped.map((site) => site.line)).toEqual([5, 10, 15]);
  });

  it("reads the default of a parameter a row has no cell for", async () => {
    const { missing, skipped } = await result(`
      it.each([['present'], ['present', 'gone-given']])('%s', (id, extra = 'gone-default') => {
        screen.getByTestId(extra)
        screen.getByTestId(id)
      })
    `);
    expect(missing.map((finding) => finding.selector)).toEqual([
      "gone-default",
      "gone-given",
    ]);
    expect(skipped).toEqual([]);
  });

  it("reads the keys and values of Object.entries, keys and values", async () => {
    const { missing, skipped } = await result(`
      const LABELS = { present: 'Shown', 'gone-key': 'Hidden' }
      for (const [id, label] of Object.entries(LABELS)) {
        it(label, () => {
          screen.getByTestId(id)
        })
      }
      Object.keys({ 'gone-inline-key': 1 }).forEach((id) => {
        screen.getByTestId(id)
      })
      Object.entries({ a: 'present', b: 'gone-value' }).forEach(([name, id]) => {
        screen.getByTestId(id)
      })
      for (const id of Object.values({ a: 'gone-of-values' })) {
        screen.getByTestId(id)
      }
    `);
    expect(missing.map((finding) => finding.selector)).toEqual([
      "gone-key",
      "gone-inline-key",
      "gone-value",
      "gone-of-values",
    ]);
    expect(skipped).toEqual([]);
  });
});

describe("ember", () => {
  const APP = {
    "package.json": manifest([
      "ember-source",
      "ember-qunit",
      "@ember/test-helpers",
      "qunit-dom",
    ]),
    "app/components/sign-in.hbs": `
      <form id="sign-in" class="card" data-test-sign-in {{on "submit" this.save}}>
        <input name="email" data-test-field="email" />
        <input name="password" data-test-field="password" />
        <button type="submit" data-test-save-button>Sign in</button>
        {{#each @rows as |row|}}
          <li data-test-row={{row.id}} data-test-unselected>{{row.title}}</li>
        {{/each}}
      </form>
    `,
    "app/components/avatar.gts": `
      import Component from '@glimmer/component'

      export default class Avatar extends Component<Signature> {
        <template>
          <img class="avatar" alt="" data-test-avatar="{{@user.id}}" />
        </template>
      }
    `,
  };

  it("reads attributes whose name is the test id", async () => {
    const result = await run({
      ...APP,
      "tests/acceptance/sign-in-test.js": `
        import { module, test } from 'qunit'
        import { click, fillIn, find, visit, waitFor } from '@ember/test-helpers'
        import { setupApplicationTest } from 'my-app/tests/helpers'

        module('Acceptance | sign in', function (hooks) {
          setupApplicationTest(hooks)

          test('signing in', async function (assert) {
            await visit('/sign-in')
            assert.dom('[data-test-sign-in]').exists()
            await fillIn('[data-test-field="email"]', 'me@example.com')
            await fillIn('[data-test-field="pasword"]', 'hunter2')
            await click('[data-test-save-btn]')
            await waitFor('[data-test-row="3"]')
            assert.dom('[data-test-avatar]').exists()
            assert.dom('[data-test-banner]').doesNotExist()
            assert.ok(find('[data-test-row]'))
          })
        })
      `,
    });
    expect(result.detected).toEqual({ tests: "ember-qunit", source: "ember" });
    expect(
      result.missing.map((finding) => [
        finding.selector,
        finding.suggestion?.value,
      ]),
    ).toEqual([
      ['[data-test-field="pasword"]', '[data-test-field="password"]'],
      ["[data-test-save-btn]", "[data-test-save-button]"],
      ["[data-test-banner]", undefined],
    ]);
    // The other direction: what the app carries and no test selects
    expect(result.unused.map((attribute) => attribute.value)).toEqual([
      '[data-test-field="password"]',
      "[data-test-save-button]",
      "[data-test-unselected]",
    ]);
    expect(result.skipped).toEqual([]);
  });

  it("reads the helpers of @ember/test-helpers and qunit-dom", async () => {
    const result = await run({
      ...APP,
      "tests/integration/sign-in-test.js": `
        import { module, test } from 'qunit'
        import { click, fillIn, findAll, render, triggerEvent } from '@ember/test-helpers'
        import { hbs } from 'ember-cli-htmlbars'

        module('Integration | sign in', function (hooks) {
          test('it renders', async function (assert) {
            await render(hbs\`<SignIn @rows={{this.rows}} />\`)
            assert.dom('#sign-in').hasClass('card', 'the form is a card')
            assert.dom('#gone-id').hasClass('gone-class')
            assert.dom('.card').hasAttribute('name', 'gone-name')
            assert.dom('.card').doesNotHaveClass('never-there')
            await fillIn('input[name="email"]', 'Typed by the test')
            await click('.gone-clicked')
            await triggerEvent('.gone-event', 'mouseenter')
            assert.strictEqual(findAll('.gone-all').length, 0)
            assert.dom('.card').hasText('Typed by the test')
          })
        })
      `,
      // The same names mean nothing where the package is not imported
      "tests/unit/utils-test.js": `
        import { click, find } from 'my-app/utils/geometry'
        click('.not-a-selector')
        find('#not-one-either')
      `,
    });
    expect(result.missing.map((finding) => finding.selector)).toEqual([
      "#gone-id",
      ".gone-class",
      '[name="gone-name"]',
      ".gone-clicked",
      ".gone-event",
      ".gone-all",
    ]);
    expect(result.warnings).toEqual([]);
  });

  it("reads template-tag test files", async () => {
    const result = await run({
      ...APP,
      "tests/integration/avatar-test.gts": `
        import { module, test } from 'qunit'
        import { click, render } from '@ember/test-helpers'
        import Avatar from 'my-app/components/avatar'

        module('Integration | avatar', function (hooks) {
          test('it renders', async function (assert) {
            const user: User = { id: 7 }
            await render(<template><Avatar @user={{user}} data-test-inline /></template>)
            assert.dom('[data-test-avatar="7"]').hasClass('avatar')
            assert.dom('[data-test-inline]').exists()
            await click('[data-test-gone-in-gts]')
          })
        })
      `,
    });
    expect(
      result.missing.map((finding) => `${finding.line} ${finding.selector}`),
    ).toEqual(["12 [data-test-gone-in-gts]"]);
  });

  it("reads a template-tag test whose class has no semicolons", async () => {
    const result = await run({
      ...APP,
      "tests/integration/demo-test.gjs": `
        import { module, test } from 'qunit'
        import { render, click } from '@ember/test-helpers'
        import Component from '@glimmer/component'
        import { service } from '@ember/service'

        class Demo extends Component {
          @service router
          <template><button data-test-save-button>Save</button></template>
        }
        const Row = <template><li data-test-row="1" /></template>
        const pick = (wide) => wide ? <template><Demo /></template> : Row

        module('demo', function (hooks) {
          test('it renders', async function (assert) {
            await render(<template><Demo /></template>)
            await click('[data-test-save-button]')
            await click('[data-test-gone-in-gjs]')
          })
        })
      `,
    });
    expect(
      result.missing.map((finding) => `${finding.line} ${finding.selector}`),
    ).toEqual(["18 [data-test-gone-in-gjs]"]);
    expect(result.unparsed).toEqual([]);
  });

  it("takes the app an addon is tried out in as source, not as tests", async () => {
    const result = await run({
      "package.json": manifest([
        "ember-source",
        "ember-qunit",
        "@ember/test-helpers",
      ]),
      "addon/components/intro.hbs": `<p data-test-intro>Hi</p>`,
      "tests/dummy/app/templates/application.hbs": `<h1 data-test-demo-intro>Demo</h1>`,
      // A component of the dummy app selects something: that is the app, not a test
      "tests/dummy/app/components/widget.js": `
        export default class Widget {
          find() { return this.element.querySelector('.inner-of-dummy') }
        }
      `,
      "tests/acceptance/demo-test.js": `
        import { click } from '@ember/test-helpers'
        await click('[data-test-demo-intro]')
        await click('[data-test-intro]')
        await click('[data-test-gone]')
      `,
    });
    expect(
      result.missing.map((finding) => `${finding.line} ${finding.selector}`),
    ).toEqual(["5 [data-test-gone]"]);
    expect(result.stats.testFiles).toBe(1);
  });

  it("reads ignore and extraPatterns in the same notation", async () => {
    expect(
      await missing(
        {
          ...APP,
          "tests/acceptance/a-test.js": `
            import { click } from '@ember/test-helpers'
            click('[data-test-legacy-menu]')
            click('[data-test-portal]')
            click('[data-test-tab="billing"]')
            click('[data-test-tab="gone"]')
            click('[data-test-gone]')
          `,
        },
        {
          ignore: ["[data-test-legacy-*]"],
          extraPatterns: ["[data-test-portal]", '[data-test-tab="billing"]'],
        },
      ),
    ).toEqual(['[data-test-tab="gone"]', "[data-test-gone]"].sort());
  });
});

describe("attributes named after their element, outside ember", () => {
  const SELECTED = [
    '[data-test-state="open"]',
    "[data-test-save]",
    '[data-test-row="3"]',
    '[data-test-kind="plain"]',
    "[data-test-made]",
    "[data-test-set]",
    "[data-test-in-pug]",
    "[data-test-really-gone]",
  ];
  const files = {
    "package.json": manifest(["cypress", "vue", "react"]),
    "src/Plain.tsx": `export const A = () => <div data-test-state="open" data-test-save data-test-never-selected />;`,
    // Each of these names the attribute some other way than on a tag
    "src/Props.tsx": `const props = { 'data-test-kind': 'plain' };\nexport const B = () => <div {...props} />;`,
    "src/Create.ts": `export const C = () => createElement('div', { "data-test-made": true });`,
    "src/Row.vue": `<template><tr v-bind:data-test-row="row.id" /></template>`,
    "src/Pug.vue": `<template lang="pug">\nbutton(data-test-in-pug)\n</template>`,
    "src/dom.ts": `el.setAttribute('data-test-set', '')`,
    "cypress/e2e/a.cy.js": SELECTED.map(
      (selector) => `cy.get(${JSON.stringify(selector)})`,
    ).join("\n"),
  };

  it("leaves them alone unless the config asks", async () => {
    const result = await run(files, { strict: true, unused: "error" });
    expect(result.missing).toEqual([]);
    expect(result.unused).toEqual([]);
    expect(result.ok).toBe(true);
  });

  it("reads them when attributes lists data-test-*, however they are written", async () => {
    const result = await run(files, {
      strict: true,
      attributes: ["data-test", "data-test-*"],
    });
    expect(result.missing.map((finding) => finding.selector)).toEqual([
      "[data-test-really-gone]",
    ]);
    expect(result.unused.map((attribute) => attribute.value)).toEqual([
      "[data-test-never-selected]",
    ]);
  });

  it("keeps the usual attributes when data-test-* is all that is listed", async () => {
    const result = await run(
      {
        ...files,
        "cypress/e2e/a.cy.js": `cy.get('[data-testid="gone-id"]'); cy.get('[data-test-save]'); cy.get('[data-test-gone]')`,
      },
      { attributes: ["data-test-*"] },
    );
    expect(result.missing.map((finding) => finding.selector)).toEqual([
      "gone-id",
      "[data-test-gone]",
    ]);
  });
});
