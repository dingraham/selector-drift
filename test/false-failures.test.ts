/**
 * Selectors the app does render, or that say nothing about what it renders, must not be
 * reported. Each case here was a false failure once.
 */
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

describe("arithmetic is not concatenation", () => {
  it("does not join a number to an index it is added to", async () => {
    const result = await run({
      "src/A.vue": `<template><li data-test="row-1"/><li data-test="row-2"/><li data-test="row-3"/></template>`,
      "cypress/e2e/a.cy.ts": `
        [0, 1, 2].forEach((i) => { cy.get(\`[data-test="row-\${i + 1}"]\`) })
        for (let i = 0; i < 3; i++) { cy.get(\`[data-test="row-\${i + 1}"]\`) }
        const first = 1
        const offset = 1
        cy.get('[data-test="row-' + (first + offset) + '"]')
      `,
    });
    expect(result.missing).toEqual([]);
    // `row-*` is what is known, and it is what the three rows are selected by
    expect(result.unused).toEqual([]);
  });

  it("still joins text to a number, and text held in names", async () => {
    expect(
      await missing({
        "src/A.vue": `<template><li data-test="row-1"/><li data-test="tab-settings"/></template>`,
        "cypress/e2e/a.cy.ts": `
          const prefix = 'tab-'
          const name = 'settings'
          const gone = 'billing'
          cy.get('[data-test="row-' + 1 + '"]')
          cy.get('[data-test="row-' + 2 + '"]')
          cy.get('[data-test="' + (prefix + name) + '"]')
          cy.get('[data-test="' + (prefix + gone) + '"]')
        `,
      }),
    ).toEqual(["row-2", "tab-billing"]);
  });

  it("reads a sum in a bound attribute of the source as unknown", async () => {
    expect(
      await missing(
        {
          "src/A.vue": `<template><li v-for="(row, i) in rows" :data-test="'row-' + (i + 1)"/></template>`,
          "cypress/e2e/a.cy.ts": `cy.get('[data-test="row-2"]')`,
        },
        { strict: true },
      ),
    ).toEqual([]);
  });
});

describe("regular expressions are not selectors", () => {
  it("does not read .should('match', /regex/) as CSS", async () => {
    const result = await run({
      "src/A.vue": `<template><b data-test="x" class="active"/></template>`,
      "cypress/e2e/a.cy.ts": `
        const REPORT = /\\/report\\.html$/
        cy.location('pathname').should('match', REPORT)
        cy.get('[data-test="x"]').invoke('text').should('match', /user\\.name/)
        cy.url().should('match', /example\\.com\\/#\\/settings/).and('match', /\\.com/)
      `,
    });
    expect(result.missing).toEqual([]);
    expect(result.stats.uses).toBe(1);
  });

  it("still reads the selector .should('match') is given", async () => {
    expect(
      await missing({
        "src/A.vue": `<template><b data-test="x" class="active"/></template>`,
        "cypress/e2e/a.cy.ts": `
          const GONE = '.gone-class'
          cy.get('[data-test="x"]').should('match', '.active')
          cy.get('[data-test="x"]').should('match', GONE)
        `,
      }),
    ).toEqual([".gone-class"]);
  });

  it("reads the escapes of a regular expression for the characters they are", async () => {
    expect(
      await missing({
        "package.json": manifest(["react", "@testing-library/react"]),
        "src/A.tsx": `export const A = () => <><b data-testid="café-menu" /><b data-testid="row-A" /></>`,
        "src/A.test.tsx": `
          screen.getByTestId(/^caf\\u00e9-menu$/)
          screen.getByTestId(/^row-\\x41$/)
          screen.getByTestId(/^gone-\\x41$/)
        `,
      }),
    ).toEqual(["gone-*"]);
  });
});

describe("values that belong together stay together", () => {
  const SRC = {
    "src/A.vue": `<template><b data-test="billing-pay"/><b data-test="profile-save"/></template>`,
  };

  it("reads each object of a list as one case", async () => {
    const result = await run({
      ...SRC,
      "cypress/e2e/a.cy.ts": `
        const cases = [{ page: 'billing', button: 'pay' }, { page: 'profile', button: 'save' }]
        cases.forEach(({ page, button }) => { cy.get(\`[data-test="\${page}-\${button}"]\`) })
        cases.forEach((item) => { cy.get(\`[data-test="\${item.page}-\${item.button}"]\`) })
        for (const { page, button } of cases) cy.get(\`[data-test="\${page}-\${button}"]\`)
        for (const item of cases) cy.get('[data-test="' + item.page + '-' + item.button + '"]')
      `,
    });
    expect(result.missing).toEqual([]);
    expect(result.stats.selectors).toBe(2);
  });

  it("reads each row of a table of a parameterised test as one case", async () => {
    const result = await run({
      "package.json": manifest(["react", "vitest", "@testing-library/react"]),
      "src/A.tsx": `export const A = () => <><b data-testid="billing-pay" /><b data-testid="profile-save" /></>`,
      "src/A.test.tsx": `
        it.each([
          { page: 'billing', button: 'pay' },
          { page: 'profile', button: 'save' },
        ])('$page', ({ page, button }) => { screen.getByTestId(\`\${page}-\${button}\`) })
        it.each([['billing', 'pay'], ['profile', 'save']])('%s', (page, button) => {
          screen.getByTestId(\`\${page}-\${button}\`)
        })
        test.for([['billing', 'pay'], ['profile', 'save']])('%s', ([page, button]) => {
          screen.getByTestId(\`\${page}-\${button}\`)
        })
        it.each\`
          page         | button
          \${'billing'} | \${'pay'}
          \${'profile'} | \${'save'}
        \`('$page', ({ page, button }) => { screen.getByTestId(\`\${page}-\${button}\`) })
      `,
    });
    expect(result.missing).toEqual([]);
    expect(result.stats.selectors).toBe(2);
  });

  it("still reports the case that is not rendered, and only that one", async () => {
    expect(
      await missing({
        ...SRC,
        "cypress/e2e/a.cy.ts": `
          const cases = [
            { page: 'billing', button: 'pay' },
            { page: 'profile', button: 'save' },
            { page: 'cart', button: 'share' },
          ]
          cases.forEach(({ page, button }) => { cy.get(\`[data-test="\${page}-\${button}"]\`) })
          for (const [page, button] of Object.entries({ wishlist: 'checkout', billing: 'pay' })) {
            cy.get(\`[data-test="\${page}-\${button}"]\`)
          }
        `,
      }),
    ).toEqual(["cart-share", "wishlist-checkout"]);
  });

  it("keeps the cases of a helper call together too", async () => {
    expect(
      await missing({
        ...SRC,
        "cypress/e2e/a.cy.ts": `
          const button = (page: string, name: string) => cy.get(\`[data-test="\${page}-\${name}"]\`)
          const cases = [['billing', 'pay'], ['profile', 'save'], ['cart', 'share']]
          cases.forEach(([page, name]) => { button(page, name) })
        `,
      }),
    ).toEqual(["cart-share"]);
  });

  it("combines the items of a loop inside another", async () => {
    expect(
      await missing({
        "src/A.vue": `<template><b data-test="a-x"/><b data-test="a-y"/><b data-test="b-x"/></template>`,
        "cypress/e2e/a.cy.ts": `
          for (const outer of ['a', 'b']) {
            for (const inner of ['x', 'y']) cy.get(\`[data-test="\${outer}-\${inner}"]\`)
          }
        `,
      }),
    ).toEqual(["b-y"]);
  });
});

describe("page objects with methods of the same name", () => {
  const SRC = {
    "src/A.vue": `<template><b data-test="login-email"/><b data-test="signup-phone"/></template>`,
  };
  const PAGES = {
    "cypress/pages/login.ts": `export class LoginPage { field(name: string) { return cy.get(\`[data-test="login-\${name}"]\`) } }`,
    "cypress/pages/signup.ts": `export class SignupPage { field(name: string) { return cy.get(\`[data-test="signup-\${name}"]\`) } }`,
  };

  it("calls the method of the class the receiver is an instance of", async () => {
    expect(
      await missing({
        ...SRC,
        ...PAGES,
        "cypress/e2e/a.cy.ts": `
          import { LoginPage } from '../pages/login'
          import { SignupPage } from '../pages/signup'
          new LoginPage().field('email')
          const signup = new SignupPage()
          signup.field('phone')
          signup.field('gone')
        `,
      }),
    ).toEqual(["signup-gone"]);
  });

  it("follows an instance that is exported, and one kept in an object", async () => {
    expect(
      await missing({
        ...SRC,
        ...PAGES,
        "cypress/pages/index.ts": `
          import { LoginPage } from './login'
          import { SignupPage } from './signup'
          export const loginPage = new LoginPage()
          export default { signup: new SignupPage() }
        `,
        "cypress/e2e/a.cy.ts": `
          import pages, { loginPage } from '../pages'
          loginPage.field('email')
          loginPage.field('gone')
          pages.signup.field('phone')
        `,
      }),
    ).toEqual(["login-gone"]);
  });

  it("goes by the name of a receiver it cannot follow", async () => {
    const result = await run({
      "package.json": manifest(["@playwright/test", "vue"]),
      "src/A.vue": `<template><b data-testid="login-email"/><b data-testid="signup-phone"/></template>`,
      "tests/pages.ts": `
        export class LoginPage { constructor(private page) {} field(name: string) { return this.page.getByTestId(\`login-\${name}\`) } }
        export class SignupPage { constructor(private page) {} field(name: string) { return this.page.getByTestId(\`signup-\${name}\`) } }
      `,
      "tests/a.spec.ts": `
        test('x', async ({ loginPage, signupPage, other }) => {
          await loginPage.field('email')
          await signupPage.field('phone')
          await signupPage.field('gone')
          await other.field('whatever')
        })
      `,
    });
    expect(result.missing.map((finding) => finding.selector)).toEqual([
      "signup-gone",
    ]);
    // Which `field` is meant can't be told: seen, and said to be unchecked
    expect(result.skipped.map((site) => site.code)).toEqual([
      "field('whatever')",
    ]);
  });

  it("finds a method the class inherits", async () => {
    expect(
      await missing({
        "src/A.vue": `<template><b data-test="present"/></template>`,
        "cypress/pages/base.ts": `export class BasePage { el(name: string) { return cy.get(\`[data-test="\${name}"]\`) } }`,
        "cypress/pages/todo.ts": `
          import { BasePage } from './base'
          export class TodoPage extends BasePage {
            open() { return this.el('present') }
            close() { return this.el('gone-inherited') }
          }
        `,
        "cypress/pages/other.ts": `export const api = { el(path: string) { return cy.request(path) } }`,
        "cypress/e2e/a.cy.ts": `
          import { TodoPage } from '../pages/todo'
          new TodoPage().el('gone-called')
        `,
      }),
    ).toEqual(["gone-called", "gone-inherited"]);
  });
});

describe("ignore comments", () => {
  const SRC = {
    "src/A.vue": `<template><b data-test="present"/></template>`,
  };

  it("covers the whole statement under a comment, however many lines it runs", async () => {
    const result = await run({
      ...SRC,
      "cypress/e2e/a.cy.ts": `
        // selector-drift-ignore: rendered by a browser extension
        cy.get('[data-test="present"]')
          .find('[data-test="beta-banner"]')
          .find('.beta-class')
          .click()

        const page = {
          // selector-drift-ignore
          beta: '[data-test="beta-property"]',
          gone: '[data-test="gone-property"]',
        }
        cy.get(
          '[data-test="beta-argument"]', // selector-drift-ignore
        )
        /* selector-drift-ignore */
        // with a second comment under it
        cy.get('[data-test="beta-stacked"]')
      `,
    });
    expect(result.missing.map((finding) => finding.selector)).toEqual([
      "gone-property",
    ]);
  });

  it("does not let a comment above a block cover what is inside it", async () => {
    expect(
      await missing({
        ...SRC,
        "cypress/e2e/a.cy.ts": `
          // selector-drift-ignore
          it('works', () => {
            cy.get('[data-test="gone-inside"]')
          })
        `,
      }),
    ).toEqual(["gone-inside"]);
  });
});

describe("documents that are not the app's", () => {
  it("leaves what a test selects on another origin alone", async () => {
    const result = await run({
      "src/A.vue": `<template><b data-test="present" id="app-login"/></template>`,
      "cypress/e2e/a.cy.ts": `
        cy.get('#app-login').click()
        cy.origin('https://login.example.com', () => {
          cy.get('#okta-signin-username').type('me')
          cy.get('[name="credentials.passcode"]').type('secret')
          cy.get('[data-test="their-submit"]').click()
        })
        cy.get('[data-test="present"]')
        cy.get('#gone-after-origin')
      `,
    });
    expect(result.missing.map((finding) => finding.selector)).toEqual([
      "#gone-after-origin",
    ]);
  });

  it("leaves what a test selects inside a frame alone, but not the frame", async () => {
    const result = await run({
      "package.json": manifest(["@playwright/test", "react"]),
      "src/A.tsx": `export const A = () => <><iframe id="pay-frame" /><button data-testid="pay" /></>`,
      "e2e/a.spec.ts": `
        import { test } from '@playwright/test'
        class Checkout {
          frame = this.page.frameLocator('#pay-frame')
          constructor(private page) { this.other = page.frameLocator('#gone-other-frame') }
          card() { return this.frame.locator('#card-in-field') }
          expiry() { return this.other.getByTestId('expiry-in-frame') }
        }
        test('pay', async ({ page }) => {
          await page.frameLocator('#pay-frame').locator('#card-number').fill('4242')
          const frame = page.frameLocator('#gone-frame')
          await frame.locator('[data-testid="cvc-in-frame"]').fill('123')
          await frame.getByTestId('zip-in-frame').fill('123')
          await page.locator('#pay-frame').contentFrame().locator('.in-frame').click()
          await page.locator('[data-testid="pay"]').click()
        })
      `,
    });
    expect(result.missing.map((finding) => finding.selector)).toEqual([
      "#gone-other-frame",
      "#gone-frame",
    ]);
  });
});

describe("selector lists and negations", () => {
  const files = (test: string) => ({
    "src/A.vue":
      '<template><button data-test="save" class="primary" id="go">x</button></template>',
    "cypress/e2e/a.cy.ts": test,
  });

  it("takes one alternative of a list being rendered as enough", async () => {
    expect(
      await missing(
        files(
          [
            `cy.get('[data-test="old-save"], [data-test="save"]')`,
            `cy.get('.legacy, .primary')`,
            `cy.get(':is(#gone, #go) > span')`,
            `cy.xpath('//*[@data-test="old-save" or @data-test="save"]')`,
            `cy.xpath('//a[@id="gone"] | //a[@id="go"]')`,
          ].join("\n"),
        ),
      ),
    ).toEqual([]);
  });

  it("reports every part of a list of which no alternative is rendered", async () => {
    expect(
      await missing(
        files(
          [
            `cy.get('[data-test="gone-a"], [data-test="gone-b"]')`,
            `cy.get('.gone-c, .gone-d')`,
          ].join("\n"),
        ),
      ),
    ).toEqual([".gone-c", ".gone-d", "gone-a", "gone-b"]);
  });

  it("still looks for a class next to an alternative that names nothing", async () => {
    expect(await missing(files(`cy.get('.gone, button')`))).toEqual([".gone"]);
  });

  it("does not ask for what a selector excludes", async () => {
    expect(
      await missing(
        files(
          [
            `cy.get('button:not([data-test="disabled"])')`,
            `cy.get('.primary:not(.loading)')`,
            `cy.xpath('//button[not(@data-test="disabled")]')`,
          ].join("\n"),
        ),
      ),
    ).toEqual([]);
  });

  it("does not read a dotted name as a tag with a class", async () => {
    expect(
      await missing(
        files(
          [
            `cy.get('Form.Item')`,
            `cy.get('users.email')`,
            `cy.get('button.gone')`,
          ].join("\n"),
        ),
      ),
    ).toEqual([".gone"]);
  });

  it("leaves a value that is matched whatever its casing unchecked", async () => {
    const result = await check({
      cwd: project(files(`cy.get('[data-test="SAVE" i]')`)),
      cache: false,
    });
    expect(result.missing).toEqual([]);
    expect(result.skipped).toHaveLength(1);
  });
});

describe("where the app's files live", () => {
  it("reads a source folder that is named like build output", async () => {
    const result = await check({
      cwd: project({
        "src/features/build/Panel.vue":
          '<template><div data-test="build-panel" /></template>',
        "src/pages/coverage/Report.vue":
          '<template><div data-test="coverage-report" /></template>',
        // Output of a build, at the root and in a package: stale copies, not the app
        "dist/Old.vue": '<template><div data-test="stale-root" /></template>',
        "packages/ui/package.json": "{}",
        "packages/ui/dist/Old.vue":
          '<template><div data-test="stale-package" /></template>',
        "packages/ui/src/Button.vue":
          '<template><div data-test="ui-button" /></template>',
        "cypress/e2e/a.cy.ts": [
          `cy.get('[data-test="build-panel"]')`,
          `cy.get('[data-test="coverage-report"]')`,
          `cy.get('[data-test="ui-button"]')`,
          `cy.get('[data-test="stale-root"]')`,
          `cy.get('[data-test="stale-package"]')`,
        ].join("\n"),
      }),
      cache: false,
      source: ["**/*.vue"],
    });
    expect(result.missing.map((finding) => finding.selector)).toEqual([
      "stale-root",
      "stale-package",
    ]);
  });
});

describe("selectors that know part of a composed attribute", () => {
  const files = (test: string) => ({
    "src/Menu.vue":
      '<template><li v-for="item in items" :data-test="`menu-item-${item.id}`" /></template>',
    "cypress/e2e/a.cy.ts": test,
  });

  it("accepts text that every value of the attribute contains", async () => {
    expect(
      await missing(
        files(
          [
            `cy.get('[data-test*="item"]')`,
            `cy.get('[data-test*="menu-item"]')`,
            `cy.get('[data-test^="menu-"]')`,
            `cy.get('[data-test*="gone"]')`,
          ].join("\n"),
        ),
      ),
    ).toEqual(["*gone*"]);
  });
});

describe("what dependencies render", () => {
  it("accepts the ids and field names they generate", async () => {
    expect(
      await missing({
        "package.json": JSON.stringify({
          dependencies: {
            react: "*",
            "react-select": "*",
            "@radix-ui/react-dialog": "*",
            "@stripe/stripe-js": "*",
          },
          devDependencies: { cypress: "*" },
        }),
        "src/App.jsx": `export const App = () => <main id="app" />`,
        "cypress/e2e/a.cy.js": [
          `cy.get('#react-select-2-input')`,
          `cy.get('[id^="radix-"]')`,
          `cy.get('.StripeElement')`,
          `cy.get('iframe[name^="__privateStripeFrame"]')`,
          `cy.get('input[name="cardnumber"]')`,
          `cy.get('#gone-id')`,
          `cy.get('input[name="gone-name"]')`,
        ].join("\n"),
      }),
    ).toEqual(["#gone-id", '[name="gone-name"]']);
  });

  it("does not without the dependency", async () => {
    expect(
      await missing({
        "package.json": JSON.stringify({
          dependencies: { react: "*" },
          devDependencies: { cypress: "*" },
        }),
        "src/App.jsx": `export const App = () => <main id="app" />`,
        "cypress/e2e/a.cy.js": [
          `cy.get('#react-select-2-input')`,
          `cy.get('input[name="cardnumber"]')`,
        ].join("\n"),
      }),
    ).toEqual(["#react-select-2-input", '[name="cardnumber"]']);
  });
});

describe("attributes written in ways HTML allows", () => {
  it("reads a value without quotes", async () => {
    expect(
      await missing({
        "src/index.html": [
          "<button data-test=save>Save</button>",
          "<input data-test=email/>",
          "<a data-test=nav-home href=/>Home</a>",
        ].join("\n"),
        "src/row.hbs": "<tr data-test=row-{{id}}></tr>",
        "cypress/e2e/a.cy.ts": [
          `cy.get('[data-test="save"]')`,
          `cy.get('[data-test="email"]')`,
          `cy.get('[data-test="nav-home"]')`,
          `cy.get('[data-test="row-7"]')`,
          `cy.get('[data-test="gone"]')`,
        ].join("\n"),
        "selector-drift.config.json": JSON.stringify({ source: ["src/**/*"] }),
      }),
    ).toEqual(["gone"]);
  });

  it("reads the attribute's name in any casing", async () => {
    expect(
      await missing(
        {
          "package.json": manifest(["@playwright/test", "react"]),
          "src/App.tsx": [
            `export const App = () => (`,
            `  <main>`,
            `    <button data-testId="save">Save</button>`,
            `    <button DATA-TESTID={"cancel"}>Cancel</button>`,
            `  </main>`,
            `)`,
          ].join("\n"),
          "e2e/a.spec.ts": [
            `import { test } from '@playwright/test'`,
            `test('x', async ({ page }) => {`,
            `  await page.getByTestId('save').click()`,
            `  await page.getByTestId('cancel').click()`,
            `  await page.getByTestId('gone').click()`,
            `})`,
          ].join("\n"),
        },
        { strict: true },
      ),
    ).toEqual(["gone"]);
  });

  it("takes a value with dots or colons that is passed down as a prop", async () => {
    expect(
      await missing({
        "src/Form.vue": [
          `<template>`,
          `  <Field qa="user.name" />`,
          `  <Field qa="form:submit" />`,
          `</template>`,
        ].join("\n"),
        "cypress/e2e/a.cy.ts": [
          `cy.get('[data-test="user.name"]')`,
          `cy.get('[data-test="form:submit"]')`,
          `cy.get('[data-test="user.gone"]')`,
        ].join("\n"),
      }),
    ).toEqual(["user.gone"]);
  });
});

describe("where a framework keeps its components", () => {
  it("reads a next app's ui, features and lib directories", async () => {
    expect(
      await missing(
        {
          "package.json": JSON.stringify({
            dependencies: { next: "*", react: "*" },
            devDependencies: { "@playwright/test": "*" },
          }),
          "app/page.tsx": `export default () => <main data-testid="home" />`,
          "ui/Button.tsx": `export const Button = () => <button data-testid="ui-button" />`,
          "features/cart/Cart.tsx": `export const Cart = () => <div data-testid="cart" />`,
          "lib/ids.ts": `export const IDS = { footer: 'footer' }`,
          "components/Footer.tsx": `import { IDS } from '../lib/ids'\nexport const Footer = () => <footer data-testid={IDS.footer} />`,
          "e2e/a.spec.ts": [
            `import { test } from '@playwright/test'`,
            `test('a', async ({ page }) => {`,
            `  await page.getByTestId('home').click()`,
            `  await page.getByTestId('ui-button').click()`,
            `  await page.getByTestId('cart').click()`,
            `  await page.getByTestId('footer').click()`,
            `  await page.getByTestId('gone').click()`,
            `})`,
          ].join("\n"),
        },
        { strict: true },
      ),
    ).toEqual(["gone"]);
  });

  it("reads a nuxt app's composables and utils", async () => {
    expect(
      await missing({
        "package.json": JSON.stringify({
          dependencies: { nuxt: "*", vue: "*" },
          devDependencies: { "@playwright/test": "*" },
        }),
        "pages/index.vue": `<template><Panel :qa="ids.panel" /></template>`,
        "composables/useIds.ts": `export const useIds = () => ({ panel: 'main-panel' })`,
        "utils/ids.ts": `export const SAVE = 'save-button'`,
        "e2e/a.spec.ts": [
          `import { test } from '@playwright/test'`,
          `test('a', async ({ page }) => {`,
          `  await page.getByTestId('main-panel').click()`,
          `  await page.getByTestId('save-button').click()`,
          `  await page.getByTestId('gone').click()`,
          `})`,
        ].join("\n"),
      }),
    ).toEqual(["gone"]);
  });
});

describe("a selector and a composed attribute that know opposite ends", () => {
  const files = (test: string) => ({
    "src/List.vue": `<template><Item kind="user" /><Item kind="order" /></template>`,
    "src/Item.vue": '<template><li :data-test="`${kind}-item`" /></template>',
    "cypress/e2e/a.cy.ts": test,
  });
  const test = [
    `cy.get('[data-test^="user-"]')`,
    `cy.get('[data-test^="order-"]')`,
    `cy.get('[data-test^="admin-"]')`,
  ].join("\n");

  it("match when source holds what would fill the gap", async () => {
    expect(await missing(files(test))).toEqual(["admin-*"]);
  });

  it("do not under --strict, where nothing is taken on trust", async () => {
    expect(await missing(files(test), { strict: true })).toEqual([
      "admin-*",
      "order-*",
      "user-*",
    ]);
  });
});

describe("attribute names in a test's selector", () => {
  it("are read in any casing, as the browser matches them", async () => {
    expect(
      await missing({
        "src/A.vue": '<template><i data-testid="save" /></template>',
        "cypress/e2e/a.cy.ts": [
          `cy.get('[data-testId="save"]')`,
          `cy.get('[DATA-TESTID="gone"]')`,
        ].join("\n"),
      }),
    ).toEqual(["gone"]);
  });
});

describe("values filled in at runtime, in languages read as text", () => {
  it("reads kotlin's and groovy's $name as unknown, not as text", async () => {
    const result = await check({
      cwd: project({
        "package.json": "{}",
        "src/index.html": `<ul><li data-test="row-1"></li></ul>`,
        "e2e/RowTest.kt": [
          "import org.openqa.selenium.By",
          "driver.findElement(By.cssSelector(\"[data-test='row-$id']\"))",
          "driver.findElement(By.cssSelector(\"[data-test='gone-${id}']\"))",
        ].join("\n"),
      }),
      cache: false,
      tests: ["e2e/RowTest.kt"],
    });
    expect(result.missing.map((finding) => finding.selector)).toEqual([
      "gone-*",
    ]);
  });
});

describe("test attributes a component gets from elsewhere", () => {
  const react = JSON.stringify({
    dependencies: { react: "*", lit: "*" },
    devDependencies: { "@playwright/test": "*" },
  });
  const spec = (...ids: string[]) =>
    [
      `import { test } from '@playwright/test'`,
      `test('a', async ({ page }) => {`,
      ...ids.map((id) => `  await page.getByTestId('${id}').click()`),
      `})`,
    ].join("\n");

  it("reads what a helper hands over as a spread, under --strict too", async () => {
    expect(
      await missing(
        {
          "package.json": react,
          "src/testing.ts": [
            `export const tid = (id: string) => ({ 'data-testid': id })`,
            `export function row(id: number) { return { 'data-testid': \`row-\${id}\`, role: 'row' } }`,
          ].join("\n"),
          "src/App.tsx": [
            `import { tid, row } from './testing'`,
            `export const App = ({ items }) => (`,
            `  <main {...tid('main-panel')}>`,
            `    <button {...tid('cancel')}>Cancel</button>`,
            `    {items.map((item) => <li {...row(item.id)} />)}`,
            `  </main>`,
            `)`,
          ].join("\n"),
          "e2e/a.spec.ts": spec("main-panel", "cancel", "row-3", "gone"),
        },
        { strict: true },
      ),
    ).toEqual(["gone"]);
  });

  it("reads a constant a lit template binds the attribute to", async () => {
    expect(
      await missing(
        {
          "package.json": react,
          "src/ids.ts": `export const IDS = { save: 'save-button' }`,
          "src/save-button.ts": [
            `import { html } from 'lit'`,
            `import { IDS } from './ids'`,
            `const LOCAL = 'local-button'`,
            `export const view = (id) => html\``,
            `  <button data-testid=\${IDS.save}>Save</button>`,
            `  <button data-testid="\${LOCAL}">Local</button>`,
            `  <button data-testid=\${id}>Any</button>`,
            `\``,
          ].join("\n"),
          "e2e/a.spec.ts": spec("save-button", "local-button", "gone"),
        },
        { strict: true },
      ),
    ).toEqual(["gone"]);
  });
});
