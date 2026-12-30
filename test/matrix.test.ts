import { describe, expect, it } from "vitest";
import { check } from "../src/index.js";
import { project } from "./helpers.js";

/**
 * Every test framework against every frontend. Each frontend renders the same small page in its
 * own syntax, and each test framework selects the same things from it in its own API: one
 * selector of every kind that is there, and one of every kind that has drifted.
 */

/** What every page renders, as the check names it. */
const PRESENT = [
  "save",
  "row-3",
  "#main",
  ".card",
  ".is-open",
  '[name="email"]',
  '"Sign in"',
  '"Email address"',
];
/** What no page renders: a typo of each kind. */
const DRIFTED = ["saev", "#mian", ".crad", '[name="emial"]', '"Sign out"'];

const isText = (selector: string) => selector.startsWith('"');

interface Frontend {
  dependencies: string[];
  files: Record<string, string>;
}

const FRONTENDS: Record<string, Frontend> = {
  vue: {
    dependencies: ["vue"],
    files: {
      "src/App.vue": `
<script setup lang="ts">
defineProps<{ rows: { id: number }[]; open: boolean }>();
</script>

<template>
  <main id="main">
    <form class="card" :class="{ 'is-open': open }">
      <label for="email">Email address</label>
      <input id="email" name="email" type="email" />
      <button data-testid="save" type="submit">Sign in</button>
    </form>
    <ul>
      <li v-for="row in rows" :key="row.id" :data-testid="\`row-\${row.id}\`">{{ row.id }}</li>
    </ul>
  </main>
</template>
`,
    },
  },
  react: {
    dependencies: ["react", "react-dom"],
    files: {
      "src/App.tsx": `
import clsx from 'clsx'

export function App({ rows, open }: { rows: { id: number }[]; open: boolean }) {
  return (
    <main id="main">
      <form className={clsx('card', { 'is-open': open })}>
        <label htmlFor="email">Email address</label>
        <input id="email" name="email" type="email" />
        <button data-testid="save" type="submit">
          Sign in
        </button>
      </form>
      <ul>
        {rows.map((row) => (
          <li key={row.id} data-testid={\`row-\${row.id}\`}>
            {row.id}
          </li>
        ))}
      </ul>
    </main>
  )
}
`,
    },
  },
  angular: {
    dependencies: ["@angular/core"],
    files: {
      "src/app/app.ts": `
import { Component, input } from '@angular/core'

@Component({ selector: 'app-root', templateUrl: './app.html' })
export class App {
  readonly rows = input<{ id: number }[]>([])
  readonly open = input(false)
}
`,
      "src/app/app.html": `
<main id="main">
  <form class="card" [class.is-open]="open()">
    <label for="email">Email address</label>
    <input id="email" name="email" type="email" />
    <button data-testid="save" type="submit">Sign in</button>
  </form>
  <ul>
    @for (row of rows(); track row.id) {
      <li [attr.data-testid]="'row-' + row.id">{{ row.id }}</li>
    }
  </ul>
</main>
`,
    },
  },
  svelte: {
    dependencies: ["svelte", "@sveltejs/kit"],
    files: {
      "src/routes/+page.svelte": `
<script lang="ts">
  let { rows, open }: { rows: { id: number }[]; open: boolean } = $props();
</script>

<main id="main">
  <form class={['card', { 'is-open': open }]}>
    <label for="email">Email address</label>
    <input id="email" name="email" type="email" />
    <button data-testid="save" type="submit">Sign in</button>
  </form>
  <ul>
    {#each rows as row (row.id)}
      <li data-testid="row-{row.id}">{row.id}</li>
    {/each}
  </ul>
</main>
`,
    },
  },
  solid: {
    dependencies: ["solid-js"],
    files: {
      "src/App.tsx": `
import { For } from 'solid-js'

export function App(props: { rows: { id: number }[]; open: boolean }) {
  return (
    <main id="main">
      <form class="card" classList={{ 'is-open': props.open }}>
        <label for="email">Email address</label>
        <input id="email" name="email" type="email" />
        <button data-testid="save" type="submit">
          Sign in
        </button>
      </form>
      <ul>
        <For each={props.rows}>{(row) => <li data-testid={\`row-\${row.id}\`}>{row.id}</li>}</For>
      </ul>
    </main>
  )
}
`,
    },
  },
  astro: {
    dependencies: ["astro"],
    files: {
      "src/pages/index.astro": `
---
const { rows, open } = Astro.props;
---

<main id="main">
  <form class:list={['card', { 'is-open': open }]}>
    <label for="email">Email address</label>
    <input id="email" name="email" type="email" />
    <button data-testid="save" type="submit">Sign in</button>
  </form>
  <ul>
    {rows.map((row) => <li data-testid={\`row-\${row.id}\`}>{row.id}</li>)}
  </ul>
</main>
`,
    },
  },
  qwik: {
    dependencies: ["@builder.io/qwik"],
    files: {
      "src/routes/index.tsx": `
import { component$ } from '@builder.io/qwik'

export default component$<{ rows: { id: number }[]; open: boolean }>(({ rows, open }) => (
  <main id="main">
    <form class={['card', { 'is-open': open }]}>
      <label for="email">Email address</label>
      <input id="email" name="email" type="email" />
      <button data-testid="save" type="submit">
        Sign in
      </button>
    </form>
    <ul>
      {rows.map((row) => (
        <li key={row.id} data-testid={\`row-\${row.id}\`}>
          {row.id}
        </li>
      ))}
    </ul>
  </main>
))
`,
    },
  },
  lit: {
    dependencies: ["lit"],
    files: {
      "src/app-root.ts": `
import { LitElement, html } from 'lit'
import { customElement, property } from 'lit/decorators.js'
import { classMap } from 'lit/directives/class-map.js'

@customElement('app-root')
export class AppRoot extends LitElement {
  @property({ attribute: false }) rows: { id: number }[] = []
  @property({ type: Boolean }) open = false

  render() {
    return html\`
      <main id="main">
        <form class=\${classMap({ card: true, 'is-open': this.open })}>
          <label for="email">Email address</label>
          <input id="email" name="email" type="email" />
          <button data-testid="save" type="submit">Sign in</button>
        </form>
        <ul>
          \${this.rows.map((row) => html\`<li data-testid="row-\${row.id}">\${row.id}</li>\`)}
        </ul>
      </main>
    \`
  }
}
`,
    },
  },
  ember: {
    dependencies: ["ember-source"],
    files: {
      "app/components/sign-in.gjs": `
<template>
  <main id="main">
    <form class="card {{if @open 'is-open'}}">
      <label for="email">Email address</label>
      <input id="email" name="email" type="email" />
      <button data-testid="save" type="submit">Sign in</button>
    </form>
    <ul>
      {{#each @rows as |row|}}
        <li data-testid="row-{{row.id}}">{{row.id}}</li>
      {{/each}}
    </ul>
  </main>
</template>
`,
    },
  },
};

interface Tester {
  /** The name the check reports for it. */
  detected: string;
  dependencies: string[];
  file: string;
  code: string;
  /** Selectors of PRESENT and DRIFTED this framework has no way to write. */
  without?: string[];
  /** Only meaningful against this frontend. */
  only?: string;
}

const TESTERS: Record<string, Tester> = {
  cypress: {
    detected: "cypress",
    dependencies: ["cypress"],
    file: "cypress/e2e/app.cy.ts",
    code: `
describe('app', () => {
  beforeEach(() => {
    cy.visit('/')
  })

  it('finds what is there', () => {
    cy.get('[data-testid="save"]').click()
    cy.get('[data-testid="row-3"]').should('exist')
    cy.get('#main').should('be.visible')
    cy.get('.card').should('have.class', 'is-open')
    cy.get('input[name="email"]').type('me@example.com')
    cy.contains('button', 'Sign in').should('be.enabled')
    cy.contains('label', 'Email address')
  })

  it('reports what is not', () => {
    cy.get('[data-testid="saev"]').click()
    cy.get('#mian').should('be.visible')
    cy.get('.crad').should('exist')
    cy.get('input[name="emial"]').clear()
    cy.contains('Sign out').click()
  })
})
`,
  },
  playwright: {
    detected: "playwright",
    dependencies: ["@playwright/test"],
    file: "e2e/app.spec.ts",
    code: `
import { expect, test } from '@playwright/test'

test.beforeEach(async ({ page }) => {
  await page.goto('/')
})

test('finds what is there', async ({ page }) => {
  await page.getByTestId('save').click()
  await expect(page.getByTestId('row-3')).toBeVisible()
  await expect(page.locator('#main')).toBeVisible()
  await expect(page.locator('.card')).toContainClass('is-open')
  await page.locator('input[name="email"]').fill('me@example.com')
  await expect(page.getByRole('button', { name: 'Sign in' })).toBeEnabled()
  await expect(page.getByLabel('Email address')).toBeVisible()
})

test('reports what is not', async ({ page }) => {
  await page.getByTestId('saev').click()
  await expect(page.locator('#mian')).toBeVisible()
  await expect(page.locator('.crad')).toBeVisible()
  await page.locator('input[name="emial"]').clear()
  await page.getByText('Sign out').click()
})
`,
  },
  webdriverio: {
    detected: "webdriverio",
    dependencies: ["webdriverio", "@wdio/cli"],
    file: "test/specs/app.e2e.ts",
    code: `
import { $, browser, expect } from '@wdio/globals'

describe('app', () => {
  beforeEach(async () => {
    await browser.url('/')
  })

  it('finds what is there', async () => {
    await $('[data-testid="save"]').click()
    await expect($('[data-testid="row-3"]')).toBeDisplayed()
    await expect($('#main')).toBeDisplayed()
    await expect($('.card')).toHaveElementClass('is-open')
    await $('input[name="email"]').setValue('me@example.com')
    await expect($('button=Sign in')).toBeEnabled()
    await expect($('label=Email address')).toBeDisplayed()
  })

  it('reports what is not', async () => {
    await $('[data-testid="saev"]').click()
    await expect($('#mian')).toBeDisplayed()
    await expect($('.crad')).toBeDisplayed()
    await $('input[name="emial"]').clearValue()
    await $('=Sign out').click()
  })
})
`,
  },
  selenium: {
    detected: "selenium",
    dependencies: ["selenium-webdriver"],
    file: "test/app.test.ts",
    code: `
import { Builder, By, until, type WebDriver } from 'selenium-webdriver'

describe('app', () => {
  let driver: WebDriver

  before(async () => {
    driver = await new Builder().forBrowser('chrome').build()
    await driver.get('http://localhost:3000')
  })
  after(() => driver.quit())

  it('finds what is there', async () => {
    await driver.findElement(By.css('[data-testid="save"]')).click()
    await driver.wait(until.elementLocated(By.xpath('//*[@data-testid="row-3"]')))
    await driver.findElement(By.id('main'))
    await driver.findElement(By.className('card'))
    await driver.findElement(By.css('form.is-open'))
    await driver.findElement(By.name('email')).sendKeys('me@example.com')
    await driver.findElement(By.xpath('//button[normalize-space()="Sign in"]'))
    await driver.findElement(By.xpath('//label[text()="Email address"]'))
  })

  it('reports what is not', async () => {
    await driver.findElement(By.css('[data-testid="saev"]')).click()
    await driver.findElement(By.id('mian'))
    await driver.findElement(By.className('crad'))
    await driver.findElement(By.name('emial')).clear()
    await driver.findElement(By.linkText('Sign out')).click()
  })
})
`,
  },
  puppeteer: {
    detected: "puppeteer",
    dependencies: ["puppeteer"],
    file: "e2e/app.test.ts",
    code: `
import puppeteer, { type Browser, type Page } from 'puppeteer'

describe('app', () => {
  let browser: Browser
  let page: Page

  beforeAll(async () => {
    browser = await puppeteer.launch()
    page = await browser.newPage()
    await page.goto('http://localhost:3000')
  })
  afterAll(() => browser.close())

  it('finds what is there', async () => {
    await page.locator('[data-testid="save"]').click()
    await page.waitForSelector('[data-testid="row-3"]')
    expect(await page.$('#main')).not.toBeNull()
    expect(await page.$$('.card.is-open')).toHaveLength(1)
    await page.locator('input[name="email"]').fill('me@example.com')
    await page.locator('::-p-text(Sign in)').wait()
    await page.locator('::-p-aria(Email address)').wait()
  })

  it('reports what is not', async () => {
    await page.locator('[data-testid="saev"]').click()
    await page.waitForSelector('#mian')
    await page.waitForSelector('.crad')
    await page.locator('input[name="emial"]').click()
    await page.locator('::-p-text(Sign out)').click()
  })
})
`,
  },
  testcafe: {
    detected: "testcafe",
    dependencies: ["testcafe"],
    file: "tests/app.ts",
    code: `
import { Selector } from 'testcafe'

fixture('app').page('http://localhost:3000')

test('finds what is there', async (t) => {
  await t
    .click(Selector('[data-testid="save"]'))
    .expect(Selector('[data-testid="row-3"]').exists)
    .ok()
    .expect(Selector('#main').visible)
    .ok()
    .expect(Selector('.card').hasClass('is-open'))
    .ok()
    .typeText('input[name="email"]', 'me@example.com')
    .expect(Selector('button').withText('Sign in').exists)
    .ok()
    .expect(Selector('label').withExactText('Email address').exists)
    .ok()
})

test('reports what is not', async (t) => {
  await t
    .click('[data-testid="saev"]')
    .expect(Selector('#mian').visible)
    .ok()
    .hover(Selector('.crad'))
    .selectText('input[name="emial"]')
    .click(Selector('a').withText('Sign out'))
})
`,
  },
  nightwatch: {
    detected: "nightwatch",
    dependencies: ["nightwatch"],
    file: "nightwatch/app.ts",
    code: `
describe('app', function () {
  beforeEach((browser) => browser.navigateTo('/'))

  it('finds what is there', function (browser) {
    browser.element.find('[data-testid="save"]').click()
    browser.assert.elementPresent('[data-testid="row-3"]')
    browser.assert.visible('#main')
    browser.assert.hasClass('.card', 'is-open')
    browser.element.find('input[name="email"]').sendKeys('me@example.com')
    browser.element.findByText('Sign in').assert.enabled()
    browser.element.findByLabelText('Email address').assert.visible()
  })

  it('reports what is not', function (browser) {
    browser.click('[data-testid="saev"]')
    browser.waitForElementVisible('#mian')
    browser.expect.element('.crad').to.be.present
    browser.clearValue('input[name="emial"]')
    browser.element.findByText('Sign out').click()
  })
})
`,
  },
  "testing-library": {
    detected: "testing-library",
    dependencies: ["@testing-library/dom", "@testing-library/user-event"],
    file: "tests/app.test.ts",
    code: `
import { screen, within } from '@testing-library/dom'
import userEvent from '@testing-library/user-event'
import { mountApp } from './mount'

describe('app', () => {
  let container: HTMLElement

  beforeEach(() => {
    container = mountApp({ rows: [{ id: 3 }], open: true })
  })

  it('finds what is there', async () => {
    const user = userEvent.setup()
    await user.click(screen.getByTestId('save'))
    expect(screen.getByTestId('row-3')).toBeInTheDocument()
    expect(container.querySelector('#main')).toBeVisible()
    expect(container.querySelector('.card')).toHaveClass('is-open')
    expect(container.querySelector('input[name="email"]')).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled()
    await user.type(screen.getByLabelText('Email address'), 'me@example.com')
  })

  it('reports what is not', () => {
    expect(screen.getByTestId('saev')).toBeInTheDocument()
    expect(container.querySelector('#mian')).toBeVisible()
    expect(container.querySelector('.crad')).toBeVisible()
    expect(container.querySelector('input[name="emial"]')).toBeEnabled()
    expect(within(container).getByText('Sign out')).toBeVisible()
  })
})
`,
  },
  "vitest-browser": {
    detected: "vitest-browser",
    dependencies: ["vitest", "@vitest/browser-playwright"],
    file: "tests/app.test.ts",
    code: `
import { expect, test } from 'vitest'
import { page } from 'vitest/browser'
import { mountApp } from './mount'

test('finds what is there', async () => {
  const container = mountApp({ rows: [{ id: 3 }], open: true })
  await page.getByTestId('save').click()
  await expect.element(page.getByTestId('row-3')).toBeVisible()
  expect(container.querySelector('#main')).not.toBeNull()
  await expect.element(page.elementLocator(container.querySelector('.card')!)).toHaveClass('is-open')
  expect(container.querySelector('input[name="email"]')).not.toBeNull()
  await expect.element(page.getByRole('button', { name: 'Sign in' })).toBeEnabled()
  await page.getByLabelText('Email address').fill('me@example.com')
})

test('reports what is not', async () => {
  const container = mountApp({ rows: [], open: false })
  await page.getByTestId('saev').click()
  expect(container.querySelector('#mian')).not.toBeNull()
  expect(container.querySelector('.crad')).not.toBeNull()
  expect(container.querySelector('input[name="emial"]')).not.toBeNull()
  await expect.element(page.getByText('Sign out')).toBeVisible()
})
`,
  },
  "vue-test-utils": {
    detected: "vue-test-utils",
    dependencies: ["@vue/test-utils"],
    file: "tests/app.spec.ts",
    only: "vue",
    // Text is asserted with wrapper.text(), not queried
    without: PRESENT.concat(DRIFTED).filter(isText),
    code: `
import { mount } from '@vue/test-utils'
import App from '../src/App.vue'

describe('app', () => {
  const wrapper = mount(App, { props: { rows: [{ id: 3 }], open: true } })

  it('finds what is there', async () => {
    await wrapper.get('[data-testid="save"]').trigger('click')
    expect(wrapper.find('[data-testid="row-3"]').exists()).toBe(true)
    expect(wrapper.get('#main').isVisible()).toBe(true)
    expect(wrapper.get('.card').classes()).toContain('is-open')
    await wrapper.get('input[name="email"]').setValue('me@example.com')
  })

  it('reports what is not', () => {
    expect(wrapper.find('[data-testid="saev"]').exists()).toBe(true)
    expect(wrapper.find('#mian').exists()).toBe(true)
    expect(wrapper.findAll('.crad')).toHaveLength(1)
    expect(wrapper.find('input[name="emial"]').exists()).toBe(true)
  })
})
`,
  },
  "angular-testbed": {
    detected: "angular-testbed",
    dependencies: ["@angular/build"],
    file: "src/app/app.spec.ts",
    only: "angular",
    // Text is asserted on textContent, not queried
    without: PRESENT.concat(DRIFTED).filter(isText),
    code: `
import { type ComponentFixture, TestBed } from '@angular/core/testing'
import { By } from '@angular/platform-browser'
import { App } from './app'

describe('App', () => {
  let fixture: ComponentFixture<App>

  beforeEach(async () => {
    await TestBed.configureTestingModule({ imports: [App] }).compileComponents()
    fixture = TestBed.createComponent(App)
    fixture.componentRef.setInput('rows', [{ id: 3 }])
    await fixture.whenStable()
  })

  it('finds what is there', () => {
    const page: HTMLElement = fixture.nativeElement
    fixture.debugElement.query(By.css('[data-testid="save"]')).nativeElement.click()
    expect(page.querySelector('[data-testid="row-3"]')).toBeTruthy()
    expect(page.querySelector('#main')).toBeTruthy()
    expect(fixture.debugElement.query(By.css('.card')).classes['is-open']).toBe(true)
    expect(page.querySelectorAll('.is-open').length).toBe(1)
    expect(page.querySelector('input[name="email"]')).toBeTruthy()
  })

  it('reports what is not', () => {
    const page: HTMLElement = fixture.nativeElement
    expect(fixture.debugElement.query(By.css('[data-testid="saev"]'))).toBeTruthy()
    expect(page.querySelector('#mian')).toBeTruthy()
    expect(fixture.debugElement.queryAll(By.css('.crad')).length).toBe(1)
    expect(page.querySelector('input[name="emial"]')).toBeTruthy()
  })
})
`,
  },
  "ember-qunit": {
    detected: "ember-qunit",
    dependencies: ["ember-qunit", "@ember/test-helpers", "qunit-dom"],
    file: "tests/acceptance/app-test.js",
    only: "ember",
    // Text is asserted with hasText(), not queried
    without: PRESENT.concat(DRIFTED).filter(isText),
    code: `
import { module, test } from 'qunit'
import { click, fillIn, find, visit } from '@ember/test-helpers'
import { setupApplicationTest } from 'my-app/tests/helpers'

module('Acceptance | app', function (hooks) {
  setupApplicationTest(hooks)

  test('finds what is there', async function (assert) {
    await visit('/')
    await click('[data-testid="save"]')
    assert.dom('[data-testid="row-3"]').exists()
    assert.dom('#main').isVisible()
    assert.dom('.card').hasClass('is-open')
    await fillIn('input[name="email"]', 'me@example.com')
  })

  test('reports what is not', async function (assert) {
    await click('[data-testid="saev"]')
    assert.dom('#mian').exists()
    assert.ok(find('.crad'))
    await fillIn('input[name="emial"]', 'me@example.com')
  })
})
`,
  },
};

const manifest = (dependencies: string[]) =>
  JSON.stringify({
    devDependencies: Object.fromEntries(
      dependencies.map((name) => [name, "*"]),
    ),
  });

async function run(tester: Tester, frontend: Frontend) {
  const result = await check({
    cwd: project({
      "package.json": manifest([
        ...tester.dependencies,
        ...frontend.dependencies,
      ]),
      [tester.file]: tester.code,
      ...frontend.files,
    }),
    cache: false,
    // Nothing may pass on the strength of a string that merely appears somewhere
    strict: true,
  });
  return {
    detected: result.detected,
    reported: [...result.missing, ...result.warnings]
      .map((finding) => finding.selector)
      .sort(),
    text: result.warnings.map((finding) => finding.selector).sort(),
    skipped: result.skipped,
    loose: result.stats.matched.loose,
  };
}

const wanted = (tester: Tester, selectors: string[]) =>
  selectors.filter((selector) => !tester.without?.includes(selector)).sort();

describe("each test framework reads every kind of selector", () => {
  // A page that renders nothing: whatever the test selects has to come back as missing
  const blank: Frontend = {
    dependencies: [],
    files: {
      "src/blank.ts": "export const nothing = null;\n",
      // Where Ember keeps its source
      "app/blank.ts": "export const nothing = null;\n",
    },
  };

  for (const [name, tester] of Object.entries(TESTERS)) {
    it(name, async () => {
      // The presets for component tests only apply beside their own framework
      const result = await run(tester, {
        ...blank,
        dependencies: tester.only ? FRONTENDS[tester.only]!.dependencies : [],
      });
      expect(result.reported).toEqual(wanted(tester, [...PRESENT, ...DRIFTED]));
      expect(result.skipped).toEqual([]);
    });
  }
});

describe("each frontend renders them for each test framework", () => {
  for (const [testerName, tester] of Object.entries(TESTERS)) {
    for (const [frontendName, frontend] of Object.entries(FRONTENDS)) {
      if (tester.only && tester.only !== frontendName) continue;
      it(`${testerName} + ${frontendName}`, async () => {
        const result = await run(tester, frontend);
        expect(result.detected).toEqual({
          tests: tester.detected,
          source: frontendName,
        });
        expect(result.reported).toEqual(wanted(tester, DRIFTED));
        // Text that is missing is a warning; everything else fails the check
        expect(result.text).toEqual(wanted(tester, DRIFTED.filter(isText)));
        expect(result.loose).toBe(0);
      });
    }
  }
});
