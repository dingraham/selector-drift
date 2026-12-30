import { describe, expect, it } from "vitest";
import { check, type CheckOptions } from "../src/index.js";
import { missing, project } from "./helpers.js";

const manifest = (dependencies: string[]) =>
  JSON.stringify({
    devDependencies: Object.fromEntries(dependencies.map((name) => [name, "*"])),
  });

const run = async (files: Record<string, string>, options: CheckOptions = {}) =>
  check({ cwd: project(files), cache: false, ...options });

describe("detecting the project", () => {
  const detected = async (
    dependencies: string[],
    files: Record<string, string>,
  ) => (await run({ "package.json": manifest(dependencies), ...files })).detected;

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
    expect(await source("@builder.io/qwik", "src/routes/index.tsx")).toBe("qwik");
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
  const SRC = { "src/App.vue": `<template><div data-test="present" id="present-id" /></template>` };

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
    ).toEqual([
      "gone-all",
      "gone-matcher",
      "gone-screen",
      "gone-standalone",
    ]);
  });
});
