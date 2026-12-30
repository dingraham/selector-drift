/**
 * Selectors a test really uses must be checked, or at least be seen as unchecked. Each case
 * here once went by without a word: a renamed attribute would not have been caught.
 */
import { mkdirSync, symlinkSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { check, type CheckOptions } from "../src/index.js";
import { EL, missing, project } from "./helpers.js";

const manifest = (dependencies: string[]) =>
  JSON.stringify({
    devDependencies: Object.fromEntries(
      dependencies.map((name) => [name, "*"]),
    ),
  });

const run = async (files: Record<string, string>, options: CheckOptions = {}) =>
  check({ cwd: project(files), cache: false, ...options });

const SRC = {
  "src/A.vue": `<template><b data-test="present"/></template>`,
};

describe("helpers that share a name with something else", () => {
  it("checks a page object's method when another object has one of the same name", async () => {
    const result = await run(
      {
        "src/A.vue": `<template><b data-test="todo-1"/></template>`,
        "cypress/pages/todo.ts": `export class TodoPage { item(id: string) { return cy.get(\`[data-test="todo-\${id}"]\`) } }`,
        "cypress/support/api.ts": `export const api = { item(id: string) { return cy.request(\`/api/items/\${id}\`) } }`,
        "cypress/e2e/a.cy.ts": `
          import { TodoPage } from '../pages/todo'
          import { api } from '../support/api'
          new TodoPage().item('1')
          new TodoPage().item('gone')
          api.item('not-a-selector')
        `,
      },
      { unused: "error" },
    );
    expect(result.missing.map((finding) => finding.selector)).toEqual([
      "todo-gone",
    ]);
    // `todo-1` is selected, so it is not unused, and the call to the API is no selector
    expect(result.unused).toEqual([]);
    expect(result.skipped).toEqual([]);
  });

  it("says so when it cannot tell which of them a call means", async () => {
    const result = await run({
      "src/A.vue": `<template><b data-test="todo-1"/></template>`,
      "cypress/pages/todo.ts": `export class TodoPage { item(id: string) { return cy.get(\`[data-test="todo-\${id}"]\`) } }`,
      "cypress/support/api.ts": `export const api = { item(id: string) { return cy.request(\`/api/items/\${id}\`) } }`,
      "cypress/e2e/a.cy.ts": `
        function check(thing) { thing.item('1') }
      `,
    });
    expect(result.missing).toEqual([]);
    expect(result.skipped.map((site) => site.code)).toEqual(["item('1')"]);
  });

  it("does not count the overloads of a method as other methods", async () => {
    expect(
      await missing({
        ...SRC,
        "cypress/pages/todo.ts": `
          export class TodoPage {
            item(id: string): Cypress.Chainable
            item(id: number): Cypress.Chainable
            item(id: string | number) { return cy.get(\`[data-test="todo-\${id}"]\`) }
          }
        `,
        "cypress/e2e/a.cy.ts": `
          function open(page) { page.item('gone') }
        `,
      }),
    ).toEqual(["todo-gone"]);
  });
});

describe("helpers under another name", () => {
  it("follows a command registered with a function declared elsewhere", async () => {
    expect(
      await missing({
        ...SRC,
        "cypress/support/selectors.ts": `
          export function byTest(id: string) { return cy.get(\`[data-test="\${id}"]\`) }
          export function within(subject, id: string) { return cy.wrap(subject).find(\`[data-test="\${id}"]\`) }
        `,
        "cypress/support/commands.ts": `
          import { byTest, within } from './selectors'
          function getBySel(sel: string) { return cy.get(\`[data-test="\${sel}"]\`) }
          Cypress.Commands.add('getBySel', getBySel)
          Cypress.Commands.add('inside', { prevSubject: true }, within)
          Cypress.Commands.addAll({ byTest })
        `,
        "cypress/e2e/a.cy.ts": `
          cy.getBySel('present')
          cy.getBySel('gone-by-reference')
          cy.byTest('gone-add-all')
          cy.get('main').inside('gone-with-subject')
        `,
      }),
    ).toEqual(["gone-add-all", "gone-by-reference", "gone-with-subject"]);
  });

  it("follows a helper that is imported under another name", async () => {
    expect(
      await missing({
        ...SRC,
        "cypress/support/el.ts": EL,
        "cypress/support/byId.ts": `export default (s: string) => cy.get(\`[data-test="\${s}"]\`)`,
        "cypress/support/named.ts": `export default function named(s: string) { return cy.get(\`[data-test="\${s}"]\`) }`,
        "cypress/e2e/a.cy.ts": `
          import { el as byTest } from '../support/el'
          import * as selectors from '../support/el'
          import byId from '../support/byId'
          import whatever from '../support/named'
          const alias = byTest
          byTest('present')
          byTest('gone-renamed')
          byId('gone-default')
          whatever('gone-named-default')
          alias('gone-alias')
          selectors.el('gone-namespace')
        `,
      }),
    ).toEqual([
      "gone-alias",
      "gone-default",
      "gone-named-default",
      "gone-namespace",
      "gone-renamed",
    ]);
  });

  it("checks the default of a parameter when the helper is called without it", async () => {
    const result = await run({
      "src/A.vue": `<template><b data-test="row-first"/></template>`,
      "cypress/e2e/a.cy.ts": `
        const row = (id = 'first') => cy.get(\`[data-test="row-\${id}"]\`)
        const cell = (id = 'gone-default') => cy.get(\`[data-test="cell-\${id}"]\`)
        const needs = (id: string) => cy.get(\`[data-test="needs-\${id}"]\`)
        row()
        cell()
        const page = { needs() {} }
        page.needs()
      `,
    });
    expect(result.missing.map((finding) => finding.selector)).toEqual([
      "cell-gone-default",
    ]);
    expect(result.skipped).toEqual([]);
  });
});

describe("values held in other shapes", () => {
  it("reads frozen, spread and destructured constants", async () => {
    expect(
      await missing({
        ...SRC,
        "cypress/support/el.ts": EL,
        "cypress/support/ids.js": `
          const COMMON = { cancel: 'gone-spread' }
          export const IDS = Object.freeze({ ...COMMON, save: 'gone-frozen', ok: 'present' })
          export const { ok, save: SAVE } = IDS
          export const [FIRST, SECOND] = ['present', 'gone-by-position']
        `,
        "cypress/e2e/a.cy.js": `
          import { el } from '../support/el'
          import { IDS, ok, SAVE, FIRST, SECOND } from '../support/ids'
          el(IDS.ok)
          el(IDS.save)
          el(IDS.cancel)
          el(ok)
          el(SAVE)
          el(FIRST)
          el(SECOND)
          el(['present', 'gone-indexed'][1])
        `,
      }),
    ).toEqual([
      "gone-by-position",
      "gone-frozen",
      "gone-frozen",
      "gone-indexed",
      "gone-spread",
    ]);
  });

  it("reads the fields of the class a method belongs to", async () => {
    expect(
      await missing({
        ...SRC,
        "cypress/support/el.ts": EL,
        "cypress/e2e/a.cy.ts": `
          import { el } from '../support/el'
          class Page {
            ids = { save: 'gone-field', ok: 'present' }
            static NAME = 'gone-static'
            constructor() { this.late = 'gone-in-constructor' }
            ok() { return el(this.ids.ok) }
            save() { return el(this.ids.save) }
            other() { return el(this.late) }
            name() { return el(Page.NAME) }
          }
          const literal = {
            id: 'gone-property',
            open() { return el(this.id) },
          }
        `,
      }),
    ).toEqual([
      "gone-field",
      "gone-in-constructor",
      "gone-property",
      "gone-static",
    ]);
  });

  it("reads a value out of an object a helper is given", async () => {
    expect(
      await missing({
        ...SRC,
        "cypress/e2e/a.cy.ts": `
          function field(options: { id: string }) { return cy.get(\`[data-test="\${options.id}"]\`) }
          const ids = () => ({ save: 'gone-returned' })
          field({ id: 'present' })
          field({ id: 'gone-option' })
          cy.get(\`[data-test="\${ids().save}"]\`)
        `,
      }),
    ).toEqual(["gone-option", "gone-returned"]);
  });

  it("reads an attribute that is named by a constant", async () => {
    const result = await run({
      ...SRC,
      "cypress/e2e/a.cy.ts": `
        const ATTR = 'data-test'
        const OTHER = 'aria-controls'
        const byId = (id: string) => \`[\${ATTR}="\${id}"]\`
        cy.get(byId('gone-helper'))
        cy.get(\`[\${ATTR}="gone-template"]\`)
        cy.get('[' + ATTR + '="gone-concatenated"]')
        cy.get(\`[\${OTHER}="not-a-test-id"]\`)
        cy.get(\`[\${Cypress.env('attribute')}="unknown-attribute"]\`)
      `,
    });
    expect(result.missing.map((finding) => finding.selector)).toEqual([
      "gone-helper",
      "gone-template",
      "gone-concatenated",
    ]);
    // An attribute nothing is known about may be the test attribute: seen as unchecked
    expect(result.skipped).toHaveLength(1);
  });
});

describe("ignore comments cover only what they are written for", () => {
  it("does not let a comment after one line cover the next", async () => {
    expect(
      await missing({
        ...SRC,
        "cypress/e2e/a.cy.ts": `
          cy.get('[data-test="beta"]') // selector-drift-ignore
          cy.get('[data-test="gone-next-line"]')
          const text = 'selector-drift-ignore'
          cy.get('[data-test="gone-after-a-string"]')
        `,
      }),
    ).toEqual(["gone-after-a-string", "gone-next-line"]);
  });
});

describe("composed attributes that only look alike", () => {
  const files = (test: string) => ({
    "src/Row.vue":
      '<template><td :data-test="`user-${id}-email`" /><td :data-test="`b-${id}-z`" /></template>',
    "cypress/e2e/a.cy.ts": `const id = Cypress.env('ID')\n${test}`,
  });

  it("are told apart by the end the patterns do not share", async () => {
    expect(
      await missing(
        files(
          [
            'cy.get(`[data-test="user-${id}-email"]`)',
            'cy.get(`[data-test="user-${id}-name"]`)',
            'cy.get(`[data-test="a-${id}-z"]`)',
          ].join("\n"),
        ),
      ),
    ).toEqual(["a-*-z", "user-*-name"]);
  });
});

describe("text a test supplies", () => {
  const app = {
    "src/A.vue": '<template><input id="new" /><p>Welcome</p></template>',
  };
  const warned = async (files: Record<string, string>) => {
    const result = await check({
      cwd: project({ ...app, ...files }),
      cache: false,
    });
    return result.warnings.map(
      (finding) => `${finding.file}:${finding.line} ${finding.selector}`,
    );
  };

  it("vouches for the file that types it, and for no other", async () => {
    expect(
      await warned({
        "cypress/e2e/a.cy.ts": `cy.get('#new').type('Buy milk')\ncy.contains('Buy milk')`,
        "cypress/e2e/b.cy.ts": `cy.contains('Buy milk')`,
      }),
    ).toEqual(['cypress/e2e/b.cy.ts:1 "Buy milk"']);
  });

  it("vouches for whole words only", async () => {
    expect(
      await warned({
        "cypress/e2e/a.cy.ts": `cy.get('#new').type('resaved it')\ncy.contains('Save')\ncy.contains('resaved')`,
      }),
    ).toEqual(['cypress/e2e/a.cy.ts:2 "Save"']);
  });

  it("is not what a test is called", async () => {
    expect(
      await warned({
        "cypress/e2e/a.cy.ts": `it('Sign out', () => {\n  cy.contains('Sign out')\n})`,
      }),
    ).toEqual(['cypress/e2e/a.cy.ts:2 "Sign out"']);
  });
});

describe("markup that is commented out", () => {
  const test = [
    `cy.get('[data-test="old-html"]')`,
    `cy.get('[data-test="old-jsx"]')`,
    `cy.get('[data-test="old-line"]')`,
    `cy.get('[data-test="old-block"]')`,
    `cy.get('[data-test="live"]')`,
    `cy.get('[data-test="in-string"]')`,
  ].join("\n");

  it("is not rendered, so it is not found", async () => {
    expect(
      await missing({
        "src/A.vue": [
          `<template>`,
          `  <!-- <button data-test="old-html">Old</button> -->`,
          `  <!--`,
          `    <button data-test="old-html">Old</button>`,
          `  -->`,
          `  <button data-test="live">Live</button>`,
          `</template>`,
        ].join("\n"),
        "src/B.jsx": [
          `export const B = () => (`,
          `  <main>`,
          `    {/* <i data-test="old-jsx" /> */}`,
          `    // <i data-test="old-line" />`,
          `    <i title="a /* b" data-test="in-string" />`,
          `  </main>`,
          `)`,
          `/*`,
          ` * <i data-test="old-block" />`,
          ` */`,
        ].join("\n"),
        "cypress/e2e/a.cy.ts": test,
      }),
    ).toEqual(["old-block", "old-html", "old-jsx", "old-line"]);
  });

  it("is read in the comment syntax of the template language", async () => {
    expect(
      await missing({
        "app/a.hbs": `{{!-- <i data-test="old-html" /> --}}\n{{! <i data-test="old-jsx" /> }}\n<i data-test="live" />`,
        "app/b.erb": `<%# <i data-test="old-line" /> %>\n<i data-test="in-string" />`,
        "app/c.html": `{% block x %}{# <i data-test="old-block" /> #}{% endblock %}`,
        "cypress/e2e/a.cy.ts": test,
        "selector-drift.config.json": JSON.stringify({
          source: ["app/**/*"],
        }),
      }),
    ).toEqual(["old-block", "old-html", "old-jsx", "old-line"]);
  });
});

describe("strings that say nothing about test attributes", () => {
  it("are not taken for one when they sit on an attribute of their own", async () => {
    expect(
      await missing({
        "src/A.vue": [
          `<template>`,
          `  <button type="submit" class="primary" @click="save" v-if="open">x</button>`,
          `  <a href="settings" target="blank" :title="tooltip">y</a>`,
          `  <Field name="email" label="Password" />`,
          `</template>`,
        ].join("\n"),
        "cypress/e2e/a.cy.ts": [
          `cy.get('[data-test="submit"]')`,
          `cy.get('[data-test="primary"]')`,
          `cy.get('[data-test="save"]')`,
          `cy.get('[data-test="open"]')`,
          `cy.get('[data-test="settings"]')`,
          `cy.get('[data-test="blank"]')`,
          `cy.get('[data-test="tooltip"]')`,
          // A prop may be passed down and end up as the test attribute
          `cy.get('[data-test="email"]')`,
          `cy.get('[data-test="Password"]')`,
        ].join("\n"),
      }),
    ).toEqual([
      "blank",
      "open",
      "primary",
      "save",
      "settings",
      "submit",
      "tooltip",
    ]);
  });
});

describe("ignore comments in source", () => {
  const unused = async (source: string) => {
    const result = await check({
      cwd: project({
        "src/A.vue": source,
        "cypress/e2e/a.cy.ts": `cy.get('[data-test="used"]')`,
      }),
      cache: false,
    });
    return result.unused.map((attribute) => attribute.value);
  };

  it("at the end of a line are about that line only", async () => {
    expect(
      await unused(
        [
          `<template>`,
          `  <i data-test="used" />`,
          `  <i data-test="kept" /> <!-- selector-drift-ignore -->`,
          `  <i data-test="spare" />`,
          `</template>`,
        ].join("\n"),
      ),
    ).toEqual(["spare"]);
  });

  it("above a tag cover the attributes written on its later lines", async () => {
    expect(
      await unused(
        [
          `<template>`,
          `  <i data-test="used" />`,
          `  <!-- selector-drift-ignore -->`,
          `  <button`,
          `    class="primary"`,
          `    data-test="kept"`,
          `  >x</button>`,
          `  <button`,
          `    class="primary"`,
          `    data-test="spare"`,
          `  >y</button>`,
          `</template>`,
        ].join("\n"),
      ),
    ).toEqual(["spare"]);
  });
});

describe("tests in languages that are read as text", () => {
  const run = async (file: string, lines: string[]) => {
    const result = await check({
      cwd: project({
        "package.json": "{}",
        "src/index.html": `<main id="present" data-test="save"></main>`,
        [file]: lines.join("\n"),
      }),
      cache: false,
      tests: [file],
    });
    return result.missing.map((f) => `${f.line} ${f.selector}`);
  };

  it("leaves out what is commented out in java", async () => {
    expect(
      await run("e2e/LoginTest.java", [
        "import org.openqa.selenium.By;",
        'driver.findElement(By.id("present"));',
        '// driver.findElement(By.id("gone-line"));',
        '/* driver.findElement(By.id("gone-block")); */',
        "/*",
        " * driver.findElement(By.cssSelector(\"[data-test='gone-doc']\"));",
        " */",
        // `//` inside a string starts a path, not a comment
        "driver.findElement(By.xpath(\"//div[@id='gone-xpath']\"));",
        "driver.findElement(By.cssSelector(\"[data-test='gone-attr']\")); // why",
      ]),
    ).toEqual(["8 #gone-xpath", "9 gone-attr"]);
  });

  it("leaves out what is commented out in python and ruby", async () => {
    expect(
      await run("tests/test_login.py", [
        "from selenium.webdriver.common.by import By",
        'driver.find_element(By.ID, "present")',
        '# driver.find_element(By.ID, "gone-line")',
        // `#` inside a string starts an id, not a comment
        'driver.find_element(By.CSS_SELECTOR, "#gone-hash")',
        "driver.find_element(By.CSS_SELECTOR, \"[data-test='gone-attr']\")  # why",
      ]),
    ).toEqual(["4 #gone-hash", "5 gone-attr"]);
    expect(
      await run("spec/system/login_spec.rb", [
        "find('#present')",
        "# find('#gone-line')",
        "=begin",
        "find('#gone-block')",
        "=end",
        "find('#gone-hash')",
      ]),
    ).toEqual(["6 #gone-hash"]);
  });

  it("takes an ignore comment to be about its own line, or the line below it", async () => {
    expect(
      await run("e2e/LoginTest.java", [
        "import org.openqa.selenium.By;",
        'driver.findElement(By.id("gone-a")); // selector-drift-ignore',
        'driver.findElement(By.id("gone-b"));',
        "// selector-drift-ignore",
        'driver.findElement(By.id("gone-c"));',
      ]),
    ).toEqual(["3 #gone-b"]);
  });
});

describe("what tests and components import", () => {
  const react = JSON.stringify({
    dependencies: { react: "*" },
    devDependencies: { "@playwright/test": "*" },
  });
  const spec = (imports: string, ...lines: string[]) =>
    [
      `import { test } from '@playwright/test'`,
      imports,
      `test('x', async ({ page }) => {`,
      ...lines.map((line) => `  ${line}`),
      `})`,
    ].join("\n");
  const app = {
    "package.json": react,
    "src/App.tsx": `export const App = () => <button data-testid="save">Save</button>`,
  };

  it("follows an alias that tsconfig declares", async () => {
    expect(
      await missing({
        ...app,
        "tsconfig.json": `{
          // Comments and trailing commas are allowed here
          "compilerOptions": { "baseUrl": ".", "paths": { "@ids/*": ["e2e/support/ids/*"], } },
        }`,
        "e2e/support/ids/buttons.ts": `export const BUTTONS = { save: 'save', remove: 'gone-remove' }`,
        "e2e/a.spec.ts": spec(
          `import { BUTTONS } from '@ids/buttons'`,
          `await page.getByTestId(BUTTONS.save).click()`,
          `await page.getByTestId(BUTTONS.remove).click()`,
        ),
      }),
    ).toEqual(["gone-remove"]);
  });

  it("follows an alias a referenced or extended tsconfig declares", async () => {
    expect(
      await missing({
        ...app,
        "tsconfig.json": `{ "files": [], "references": [{ "path": "./tsconfig.app.json" }] }`,
        "tsconfig.app.json": `{ "extends": "./tsconfig.base.json" }`,
        "tsconfig.base.json": `{ "compilerOptions": { "paths": { "#testing": ["./testing/index.ts"] } } }`,
        "testing/index.ts": `export const REMOVE = 'gone-remove'`,
        "e2e/a.spec.ts": spec(
          `import { REMOVE } from '#testing'`,
          `await page.getByTestId(REMOVE).click()`,
        ),
      }),
    ).toEqual(["gone-remove"]);
  });

  it("takes `@/` for the source directory when nothing says otherwise", async () => {
    // Strict, or the string in the file of ids would itself count as a loose match
    expect(
      await missing(
        {
          ...app,
          "src/testIds.ts": `export const IDS = { remove: 'gone-remove' } as const`,
          "e2e/a.spec.ts": spec(
            `import { IDS } from '@/testIds'`,
            `await page.getByTestId(IDS.remove).click()`,
          ),
        },
        { strict: true },
      ),
    ).toEqual(["gone-remove"]);
  });

  it("reads helpers kept outside the test directory, and what those import", async () => {
    const result = await check({
      cwd: project({
        ...app,
        "shared/page-objects/login.ts": [
          `import type { Page } from '@playwright/test'`,
          `import { byTest } from './by-test'`,
          `import './setup'`,
          `export const submit = (page: Page) => byTest(page, 'gone-submit')`,
        ].join("\n"),
        "shared/page-objects/by-test.ts": `import type { Page } from '@playwright/test'\nexport const byTest = (page: Page, id: string) => page.locator(\`[data-testid="\${id}"]\`)`,
        "shared/page-objects/setup.ts": `export const ready = (page) => page.locator('[data-testid="gone-ready"]')`,
        "e2e/a.spec.ts": spec(
          `import { submit } from '../shared/page-objects/login'`,
          `await submit(page).click()`,
        ),
      }),
      cache: false,
    });
    expect(
      result.missing.map((finding) => `${finding.file} ${finding.selector}`),
    ).toEqual([
      "e2e/a.spec.ts gone-submit",
      "shared/page-objects/setup.ts gone-ready",
    ]);
  });

  it("reads a package of the same workspace", async () => {
    const cwd = project({
      ...app,
      "packages/test-ids/package.json": `{ "name": "@acme/test-ids", "main": "dist/index.js" }`,
      "packages/test-ids/src/index.ts": `export const REMOVE = 'gone-remove'`,
      "e2e/a.spec.ts": spec(
        `import { REMOVE } from '@acme/test-ids'`,
        `await page.getByTestId(REMOVE).click()`,
      ),
    });
    mkdirSync(path.join(cwd, "node_modules/@acme"), { recursive: true });
    symlinkSync(
      path.join(cwd, "packages/test-ids"),
      path.join(cwd, "node_modules/@acme/test-ids"),
      "dir",
    );
    const result = await check({ cwd, cache: false });
    expect(result.missing.map((finding) => finding.selector)).toEqual([
      "gone-remove",
    ]);
  });

  it("does not guess at an import it cannot follow", async () => {
    // Another file happens to declare the same name: that is not what is imported
    const result = await check({
      cwd: project({
        ...app,
        "e2e/other.spec.ts": `export const REMOVE = 'gone-elsewhere'`,
        "e2e/a.spec.ts": spec(
          `import { REMOVE } from '@vendor/ids'`,
          `await page.getByTestId(REMOVE).click()`,
        ),
      }),
      cache: false,
    });
    expect(result.missing).toEqual([]);
    expect(result.skipped.map((site) => site.code)).toEqual([
      "getByTestId(REMOVE)",
    ]);
  });

  it("follows what a component binds a test attribute to, under --strict too", async () => {
    const files = {
      "package.json": react,
      "tsconfig.json": `{ "compilerOptions": { "paths": { "@/*": ["./src/*"] } } }`,
      "src/ids.ts": [
        `export const IDS = { save: 'save-button', row: (id: number) => \`row-\${id}\` } as const`,
        `export enum Panel { Main = 'main-panel' }`,
        `export default { footer: 'app-footer' }`,
      ].join("\n"),
      "src/App.tsx": [
        `import { IDS, Panel } from '@/ids'`,
        `import ids from './ids'`,
        `export const App = () => (`,
        `  <main data-testid={Panel.Main}>`,
        `    <button data-testid={IDS.save}>Save</button>`,
        `    <footer data-testid={ids.footer} />`,
        `  </main>`,
        `)`,
      ].join("\n"),
      "e2e/a.spec.ts": spec(
        `import { IDS } from '../src/ids'`,
        `await page.getByTestId(IDS.save).click()`,
        `await page.getByTestId('main-panel').click()`,
        `await page.getByTestId('app-footer').click()`,
        `await page.getByTestId('gone').click()`,
      ),
    };
    expect(await missing(files, { strict: true })).toEqual(["gone"]);
    const result = await check({ cwd: project(files), cache: false });
    expect(result.stats.matched).toEqual({ exact: 3, pattern: 0, loose: 0 });
  });

  it("gives the same answer from the cache", async () => {
    const cwd = project({
      "node_modules/.keep": "",
      ...app,
      "src/ids.ts": `export const IDS = { save: 'save' }`,
      "src/Other.tsx": `import { IDS } from './ids'\nexport const Other = () => <i data-testid={IDS.save} />`,
      "shared/ids.ts": `export const REMOVE = 'gone-remove'`,
      "e2e/a.spec.ts": spec(
        `import { REMOVE } from '../shared/ids'\nimport { IDS } from '../src/ids'`,
        `await page.getByTestId(REMOVE).click()`,
        `await page.getByTestId(IDS.save).click()`,
      ),
    });
    const cold = await check({ cwd });
    const warm = await check({ cwd });
    expect(cold.missing.map((finding) => finding.selector)).toEqual([
      "gone-remove",
    ]);
    expect(warm.stats.cacheMisses).toBe(0);
    expect({ ...warm, stats: null }).toEqual({ ...cold, stats: null });
  });
});

describe("where a framework keeps its files", () => {
  it("reads the tests of every playwright project", async () => {
    const result = await check({
      cwd: project({
        "package.json": JSON.stringify({
          dependencies: { react: "*" },
          devDependencies: { "@playwright/test": "*" },
        }),
        "playwright.config.ts": [
          `import { defineConfig } from '@playwright/test'`,
          `export default defineConfig({`,
          `  // testDir: './old',`,
          `  projects: [`,
          `    { name: 'smoke', testDir: './smoke' },`,
          `    { name: 'checkout', testDir: './flows/checkout' },`,
          `  ],`,
          `})`,
        ].join("\n"),
        "src/App.tsx": `export const App = () => <main data-testid="app" />`,
        "smoke/a.spec.ts": `import { test } from '@playwright/test'\ntest('a', async ({ page }) => { await page.getByTestId('gone-smoke').click() })`,
        "flows/checkout/b.spec.ts": `import { test } from '@playwright/test'\ntest('b', async ({ page }) => { await page.getByTestId('gone-checkout').click() })`,
        "old/c.spec.ts": `import { test } from '@playwright/test'\ntest('c', async ({ page }) => { await page.getByTestId('gone-old').click() })`,
      }),
      cache: false,
    });
    expect(result.stats.testFiles).toBe(2);
    expect(result.missing.map((finding) => finding.selector)).toEqual([
      "gone-checkout",
      "gone-smoke",
    ]);
  });
});

describe("helpers loaded with require", () => {
  const app = {
    "src/A.vue": '<template><button data-test="save">x</button></template>',
  };
  const helper = `const el = (s) => cy.get(\`[data-test="\${s}"]\`)\n`;

  it.for([
    [
      "destructured from module.exports",
      `${helper}module.exports = { el }\n`,
      `const { el } = require('../support/el')\nel('save')\nel('gone')\n`,
    ],
    [
      "destructured under another name",
      `${helper}module.exports = { byTest: el }\n`,
      `const { byTest: q } = require('../support/el')\nq('save')\nq('gone')\n`,
    ],
    [
      "as the module itself",
      `${helper}module.exports = el\n`,
      `const byTest = require('../support/el')\nbyTest('save')\nbyTest('gone')\n`,
    ],
    [
      "as a property of the module",
      `${helper}exports.el = el\n`,
      `const el = require('../support/el').el\nel('save')\nel('gone')\n`,
    ],
    [
      "from a module written with export",
      `export const el = (s) => cy.get(\`[data-test="\${s}"]\`)\n`,
      `const { el } = require('../support/el')\nel('save')\nel('gone')\n`,
    ],
    [
      "called on the module",
      `${helper}module.exports = { el }\n`,
      `const helpers = require('../support/el')\nhelpers.el('save')\nhelpers.el('gone')\n`,
    ],
  ] as const)("follows a helper %s", async ([, support, test]) => {
    const result = await check({
      cwd: project({
        ...app,
        "cypress/support/el.js": support,
        "cypress/e2e/a.cy.js": test,
      }),
      cache: false,
    });
    expect(result.missing.map((finding) => finding.selector)).toEqual(["gone"]);
    expect(result.stats.uses).toBe(2);
  });

  it("reads constants a module exports the same way", async () => {
    expect(
      await missing({
        ...app,
        "cypress/support/ids.js": `const SAVE = 'save'\nmodule.exports = { SAVE, REMOVE: 'gone-remove' }\nmodule.exports.CANCEL = 'gone-cancel'\n`,
        "cypress/e2e/a.cy.js": [
          `const { SAVE, REMOVE } = require('../support/ids')`,
          `const ids = require('../support/ids')`,
          `cy.get(\`[data-test="\${SAVE}"]\`)`,
          `cy.get(\`[data-test="\${REMOVE}"]\`)`,
          `cy.get(\`[data-test="\${ids.CANCEL}"]\`)`,
        ].join("\n"),
      }),
    ).toEqual(["gone-cancel", "gone-remove"]);
  });
});

describe("a helper exported under another name than it is declared by", () => {
  it("is followed through the export", async () => {
    const result = await check({
      cwd: project({
        "src/A.vue": '<template><button data-test="save">x</button></template>',
        "cypress/support/el.ts": `const el = (s: string) => cy.get(\`[data-test="\${s}"]\`)\nexport { el as byTest }\n`,
        "cypress/e2e/a.cy.ts": `import { byTest as q } from '../support/el'\nq('save')\nq('gone')\n`,
      }),
      cache: false,
    });
    expect(result.missing.map((finding) => finding.selector)).toEqual(["gone"]);
    expect(result.stats.uses).toBe(2);
  });
});
