import { describe, expect, it } from "vitest";
import { check, formatReport, type CheckOptions } from "../src/index.js";
import { missing, project, write } from "./helpers.js";

/** A Vue app that writes ids, classes and names in most of the ways Vue allows. */
const VUE = {
  "src/App.vue": `
    <template>
      <div id="app" class="shell wide">
        <form id="login" class="form" :class="{ 'is-busy': busy, error }">
          <label for="email-field">Email</label>
          <input name="email" :id="\`field-\${name}\`" :class="['input', size, \`input--\${kind}\`]" />
          <button class="btn btn-primary" :class="busy ? 'btn-busy' : ''">Sign in</button>
        </form>
      </div>
    </template>
  `,
};

const run = async (files: Record<string, string>, options: CheckOptions = {}) =>
  check({ cwd: project(files), cache: false, ...options });

const selectors = (findings: { selector: string }[]) =>
  findings.map((finding) => finding.selector).sort();

describe("ids, classes and names", () => {
  it("checks them in cypress selectors and assertions", async () => {
    expect(
      await missing({
        ...VUE,
        "cypress/e2e/a.cy.ts": `
          cy.get('#login')
          cy.get('#logout')
          cy.get('form.form .btn-primary')
          cy.get('.btn-secondary')
          cy.get('input[name="email"]')
          cy.get('[name="password"]')
          cy.get('#field-email')
          cy.get('.input--large')
          cy.get('label[for="email-field"]')
          cy.get('.is-busy').should('have.class', 'error')
          cy.get('.btn').should('have.class', 'btn-gone')
          cy.get('button').find('.nope').parents('.shell')
          cy.get('button').should('have.attr', 'name', 'gone-name')
          cy.get('button').should('not.have.class', 'never-there')
          cy.contains('.btn-missing', 'Sign in')
        `,
      }),
    ).toEqual([
      "#logout",
      ".btn-gone",
      ".btn-missing",
      ".btn-secondary",
      ".nope",
      '[name="gone-name"]',
      '[name="password"]',
    ]);
  });

  it("says nothing about selectors that only name tags, states or positions", async () => {
    const result = await run({
      ...VUE,
      "cypress/e2e/a.cy.ts": `
        cy.get('button')
        cy.get('ul > li:first-child')
        cy.get('input[type="text"]:visible')
        cy.get('@alias')
        cy.get(someVariable)
        cy.get('#login')
      `,
    });
    expect(result.missing).toEqual([]);
    expect(result.skipped).toEqual([]);
    expect(result.stats.uses).toBe(1);
  });

  it("follows helpers that build an id or class selector", async () => {
    const result = await run({
      ...VUE,
      "cypress/support/helpers.ts": `
        export const byId = (id: string) => cy.get(\`#\${id}\`)
        export const field = (name: string) => cy.get(\`input[name="\${name}"]\`)
      `,
      "cypress/e2e/a.cy.ts": `
        import { byId, field } from '../support/helpers'
        byId('login')
        byId('gone')
        field('email')
        field('phone')
        byId(runtimeValue)
      `,
    });
    expect(selectors(result.missing)).toEqual(["#gone", '[name="phone"]']);
    // An id that is only known at runtime is skipped, like a test id would be
    expect(result.skipped.map((site) => site.code)).toEqual([
      "byId(runtimeValue)",
    ]);
  });

  it("checks them in playwright locators, page actions and assertions", async () => {
    expect(
      await missing({
        "package.json":
          '{"dependencies":{"vue":"*"},"devDependencies":{"@playwright/test":"*"}}',
        ...VUE,
        "tests/a.spec.ts": `
          import { test, expect } from '@playwright/test'
          test('x', async ({ page }) => {
            await page.locator('#login').click()
            await page.locator('css=.shell >> .gone-in-chain').click()
            await page.locator('xpath=//form[@id="gone-xpath"]').click()
            await page.click('#gone-click')
            await page.fill('[name="email"]', 'someone@example.com')
            await expect(page.locator('.btn')).toHaveClass(/btn-primary/)
            await expect(page.locator('.btn')).toHaveClass('btn gone-class')
            await expect(page.locator('.btn')).not.toHaveClass('never-there')
            await expect(page.locator('input')).toHaveAttribute('name', 'gone-attr')
            await expect(page.locator('form')).toHaveId('gone-had-id')
            await page.locator('id=gone-engine').click()
            // On a locator, fill() takes a value and not a selector
            await page.locator('input').fill('.not-a-class')
          })
        `,
      }),
    ).toEqual([
      "#gone-click",
      "#gone-engine",
      "#gone-had-id",
      "#gone-xpath",
      ".gone-class",
      ".gone-in-chain",
      '[name="gone-attr"]',
    ]);
  });

  it("checks them in selenium, webdriverio, puppeteer and testcafe", async () => {
    expect(
      await missing(
        {
          ...VUE,
          "e2e/selenium.spec.ts": `
            driver.findElement(By.id('login'))
            driver.findElement(By.id('gone-by-id'))
            driver.findElement(By.className('btn'))
            driver.findElement(By.className('gone-by-class'))
            driver.findElement(By.name('email'))
            driver.findElement(By.name('gone-by-name'))
            driver.findElement(By.css('.gone-by-css'))
            driver.findElement(By.xpath('//*[contains(@class, "gone-by-xpath")]'))
          `,
          "e2e/wdio.spec.ts": `
            $('#login')
            $('#gone-wdio')
            $$('.btn')
            $('.gone-wdio=Sign in')
            browser.$('form').$('.gone-nested')
          `,
          "e2e/puppeteer.spec.ts": `
            await page.$('#login')
            await page.waitForSelector('.gone-puppeteer')
            await page.$eval('#gone-eval', (el) => el.textContent)
            await page.type('[name="gone-typed-into"]', 'hello')
          `,
          "e2e/testcafe.spec.ts": `
            const form = Selector('#login').find('.gone-testcafe')
            await t.click('#gone-t-click').typeText('[name="email"]', 'hello')
            await t.expect(Selector('input').withAttribute('name', 'gone-with-attr').exists).ok()
          `,
        },
        { tests: ["e2e/**/*.ts"] },
      ),
    ).toEqual([
      "#gone-by-id",
      "#gone-eval",
      "#gone-t-click",
      "#gone-wdio",
      ".*gone-by-xpath*",
      ".gone-by-class",
      ".gone-by-css",
      ".gone-nested",
      ".gone-puppeteer",
      ".gone-testcafe",
      ".gone-wdio",
      '[name="gone-by-name"]',
      '[name="gone-typed-into"]',
      '[name="gone-with-attr"]',
    ]);
  });

  it("checks them in component and unit tests", async () => {
    expect(
      await missing(
        {
          ...VUE,
          "src/App.spec.ts": `
            const wrapper = mount(App)
            wrapper.find('#login')
            wrapper.find('.gone-vtu')
            wrapper.findAll('.btn')
            container.querySelector('#gone-dom')
            document.getElementById('gone-get-by-id')
            expect(wrapper.find('button').classes()).toContain('btn')
            expect(screen.getByRole('button')).toHaveClass('btn', 'gone-jest-dom')
          `,
        },
        { tests: ["src/**/*.spec.ts"] },
      ),
    ).toEqual(["#gone-dom", "#gone-get-by-id", ".gone-jest-dom", ".gone-vtu"]);
  });

  it("does not read property paths and other dotted strings as selectors", async () => {
    const result = await run({
      ...VUE,
      "cypress/e2e/a.cy.ts": `
        _.get(user, 'profile.name')
        map.get('user.name')
        cy.wrap(user).its('profile.name')
        cy.fixture('users.json')
        cy.intercept('GET', '/api/users.json')
        cy.visit('/index.html#section')
        expect(color).to.equal('#fff')
        cy.get('input').type('first.last@example.com')
        import('./helpers.js')
      `,
    });
    expect(result.missing).toEqual([]);
    expect(result.stats.uses).toBe(0);
  });

  it("honours the level of each kind", async () => {
    const files = {
      ...VUE,
      "cypress/e2e/a.cy.ts": `
        cy.get('#gone-id')
        cy.get('.gone-class')
        cy.get('[name="gone-name"]')
        cy.get('[data-test="gone-test-id"]')
      `,
    };
    const off = await run(files, {
      selectors: { id: "off", class: "off", name: "off" },
    });
    expect(selectors(off.missing)).toEqual(["gone-test-id"]);

    const warn = await run(files, { selectors: { id: "warn", class: "warn" } });
    expect(selectors(warn.missing)).toEqual([
      '[name="gone-name"]',
      "gone-test-id",
    ]);
    expect(selectors(warn.warnings)).toEqual(["#gone-id", ".gone-class"]);
    expect(warn.warnings.map((finding) => finding.kind)).toEqual([
      "id",
      "class",
    ]);
    expect(warn.ok).toBe(false);

    const onlyWarnings = await run(files, {
      selectors: { id: "warn", class: "warn", name: "warn" },
      ignore: ["gone-test-id"],
    });
    expect(onlyWarnings.ok).toBe(true);
    expect(onlyWarnings.stats.warnings).toBe(3);
  });

  it("reads ignore and extraPatterns in the notation reports use", async () => {
    expect(
      await missing(
        {
          ...VUE,
          "cypress/e2e/a.cy.ts": `
            cy.get('#legacy-header')
            cy.get('.portal-menu')
            cy.get('[name="csrf"]')
            cy.get('#still-missing')
          `,
        },
        {
          ignore: ["#legacy-*", '[name="csrf"]'],
          extraPatterns: [".portal-*"],
        },
      ),
    ).toEqual(["#still-missing"]);
  });

  it("suggests the nearest value of the same kind", async () => {
    const result = await run(
      {
        ...VUE,
        // The same letters on a test attribute are not what was meant
        "src/Other.vue": `<template><div data-test="logim" /></template>`,
        "cypress/e2e/a.cy.ts": `cy.get('#logim')\ncy.get('.btn-primery')`,
      },
      { strict: true },
    );
    expect(
      result.missing.map((finding) => [
        finding.selector,
        finding.suggestion?.value,
        finding.suggestion?.file,
      ]),
    ).toEqual([
      ["#logim", "#login", "src/App.vue"],
      [".btn-primery", ".btn-primary", "src/App.vue"],
    ]);
    const report = formatReport(result);
    expect(report).toContain('"#logim" is not rendered by any source file');
    expect(report).toContain('did you mean "#login"? (src/App.vue)');
  });

  it("keeps ids and classes out of the unused report", async () => {
    const result = await run({
      ...VUE,
      "cypress/e2e/a.cy.ts": `cy.get('#login')`,
    });
    expect(result.unused).toEqual([]);
  });

  it("keeps kinds apart: a class does not satisfy an id or a test id", async () => {
    expect(
      await missing(
        {
          "src/App.vue": `
          <template>
            <div class="alpha" id="beta" data-test="gamma" :data-test="\`\${kind}-card\`" />
          </template>
        `,
          "cypress/e2e/a.cy.ts": `
          cy.get('#alpha')
          cy.get('.beta')
          cy.get('.gamma')
          cy.get('.user-card')
          cy.get('[data-test="alpha"]')
        `,
        },
        { strict: true },
      ),
    ).toEqual(["#alpha", ".beta", ".gamma", ".user-card", "alpha"]);
  });
});

describe("where source writes ids, classes and names", () => {
  const TEST = (selectors: string[]) => ({
    "cypress/e2e/a.cy.ts": selectors
      .map((selector) => `cy.get(${JSON.stringify(selector)})`)
      .join("\n"),
  });
  /** Which of the selectors are not found, checking strictly: no loose matches. */
  const absent = async (
    source: Record<string, string>,
    selectors: string[],
    options: CheckOptions = {},
  ) =>
    missing(
      { ...source, ...TEST(selectors) },
      { source: ["src/**/*"], strict: true, ...options },
    );

  it("react: className strings, templates, clsx, cva and props", async () => {
    expect(
      await absent(
        {
          "src/App.tsx": `
            const button = cva('btn-base', {
              variants: { intent: { primary: 'btn-intent-primary', danger: ['btn-intent-danger', 'bold'] } },
            })
            export function App({ active, size, id }) {
              return (
                <main id="root-main" className="layout layout--wide">
                  <nav className={\`nav \${active ? 'nav-open' : 'nav-closed'} nav--\${size}\`} />
                  <ul className={clsx('list', { 'list-empty': !items.length, dense }, active && 'list-active')} />
                  <li id={\`item-\${id}\`} className={cn(styles.item, 'item')} />
                  <Field name="username" inputClassName="field-input" wrapperClass="field-wrap" />
                  <label htmlFor="terms">Terms</label>
                  <input id={'terms'} name={\`answer-\${id}\`} {...register('nickname')} />
                  <button className={button({ intent: 'primary' })} />
                  <span className={tab === 'home' ? 'tab-on' : 'tab-off'} />
                </main>
              )
            }
          `,
        },
        [
          "#root-main",
          ".layout--wide",
          ".nav",
          ".nav-open",
          ".nav-closed",
          ".nav--large",
          ".list-empty",
          ".dense",
          ".list-active",
          "#item-7",
          ".item",
          '[name="username"]',
          ".field-input",
          ".field-wrap",
          "#terms",
          '[name="answer-3"]',
          '[name="nickname"]',
          ".btn-base",
          ".btn-intent-danger",
          ".bold",
          ".tab-off",
          // A string that is compared against is not a class
          ".home",
          ".absent",
          "#absent",
        ],
      ),
    ).toEqual(["#absent", ".absent", ".home"]);
  });

  it("vue: object, array and bound forms, and render functions", async () => {
    expect(
      await absent(
        {
          "src/App.vue": `
            <template>
              <section :id="sectionId" class="panel" :class="[{ [openClass]: open, 'panel-pinned': pinned }, kind]">
                <BaseInput v-bind:name="'query'" input-class="search-input" :wrapper-class="'search-wrap'" />
                <a :class="isActive ? 'link-active' : 'link-idle'" :id="'link-' + n" />
              </section>
            </template>
            <script setup>
            const sectionId = 'main-section'
            const node = h('div', { class: ['rendered', { 'rendered-on': on }], id: 'from-h' })
            </script>
          `,
        },
        [
          "#main-section",
          ".panel",
          ".panel-pinned",
          '[name="query"]',
          ".search-input",
          ".search-wrap",
          ".link-active",
          ".link-idle",
          "#link-4",
          ".rendered",
          ".rendered-on",
          ".absent",
        ],
      ),
    ).toEqual([".absent"]);
  });

  it("angular: bindings, ngClass, host metadata and reactive forms", async () => {
    expect(
      await absent(
        {
          "src/app/login.html": `
            <form id="login-form" class="form" [class.form-busy]="busy" [ngClass]="{ 'form-error': failed, compact: dense }">
              <input formControlName="email" [id]="'email-' + index" [attr.name]="'contact'" />
              <button class="btn item-{{ kind }}" [class]="['a-from-array', extra]">Go</button>
              <p attr.id="hint-{{ index }}"></p>
            </form>
          `,
          "src/app/login.ts": `
            @Component({
              selector: 'app-login',
              templateUrl: './login.html',
              host: { class: 'login-host', '[class.login-active]': 'active', '[id]': '"host-id"' },
            })
            export class Login {
              @HostBinding('class.login-bound') bound = true
            }
          `,
        },
        [
          "#login-form",
          ".form-busy",
          ".form-error",
          ".compact",
          '[formControlName="email"]',
          "input[formcontrolname='email']",
          "#email-2",
          '[name="contact"]',
          ".item-large",
          ".a-from-array",
          "#hint-3",
          ".login-host",
          ".login-active",
          "#host-id",
          ".login-bound",
          ".absent",
          '[formControlName="absent"]',
        ],
      ),
    ).toEqual([".absent", '[formcontrolname="absent"]']);
  });

  it("svelte, astro, solid and lit", async () => {
    expect(
      await absent(
        {
          "src/Card.svelte": `
            <div id="card-{id}" class="card {wide ? 'card-wide' : 'card-narrow'}" class:card-open={open} class:shadow>
              <input name=quantity id=qty class={['qty', { 'qty-max': max }]} />
              <button {id} class="more-{kind}">More</button>
            </div>
            <style>.card :global(.from-style) { color: red }</style>
          `,
          "src/Page.astro": `
            <main class:list={['page', { 'page-dark': dark }, [extra]]} id="astro-main">
              <slot />
            </main>
          `,
          "src/Solid.tsx": `
            export const Tabs = (props) => (
              <ul class="tabs" classList={{ 'tabs-vertical': props.vertical }} id="solid-tabs">
                <li class={["tab", props.class, { 'tab-on': props.on }]} />
              </ul>
            )
          `,
          "src/lit-element.ts": `
            class MyElement extends LitElement {
              render() {
                return html\`<div id="lit-root" class="lit \${classMap({ 'lit-on': this.on })}">
                  <input name="lit-field" class=\${this.inputClass} />
                </div>\`
              }
            }
          `,
        },
        [
          "#card-12",
          ".card",
          ".card-wide",
          ".card-narrow",
          ".card-open",
          ".shadow",
          '[name="quantity"]',
          "#qty",
          ".qty-max",
          ".more-info",
          ".page",
          ".page-dark",
          "#astro-main",
          ".tabs-vertical",
          "#solid-tabs",
          ".tab-on",
          "#lit-root",
          ".lit",
          ".lit-on",
          '[name="lit-field"]',
          ".absent",
          // Styled, but not written on an element: only a loose match
          ".from-style",
        ],
      ),
    ).toEqual([".absent", ".from-style"]);
  });

  it("plain html, the dom api and jquery", async () => {
    expect(
      await absent(
        {
          "src/index.html": `
            <body class=landing id=top>
              <div id='app' class='container
                container-fluid'></div>
              <input name='q' />
            </body>
          `,
          "src/dom.js": `
            const el = document.createElement('div')
            el.id = 'made-by-dom'
            el.className = 'dom-one dom-two'
            el.classList.add('dom-added', 'dom-more')
            el.classList.toggle('dom-toggled', on)
            el.setAttribute('id', 'set-id')
            el.setAttribute('name', 'set-name')
            el.setAttribute('class', 'set-class')
            $(el).addClass('jq-added')
          `,
        },
        [
          ".landing",
          "#top",
          "#app",
          ".container-fluid",
          '[name="q"]',
          "#made-by-dom",
          ".dom-two",
          ".dom-more",
          ".dom-toggled",
          "#set-id",
          '[name="set-name"]',
          ".set-class",
          ".jq-added",
          ".absent",
        ],
      ),
    ).toEqual([".absent"]);
  });

  it("follows a class list kept under a name to where the file declares it", async () => {
    expect(
      await absent(
        {
          "src/Panel.vue": `
            <script setup lang="ts">
            const panelClasses = computed(() => ({
              panel: true,
              'panel--open': props.open,
            }))
            </script>
            <template><div :class="panelClasses" /></template>
          `,
          "src/Legacy.vue": `
            <template><div :class="rowClasses" /></template>
            <script>
            export default {
              computed: {
                rowClasses() {
                  return ['row', { striped: this.striped }]
                },
              },
            }
            </script>
          `,
          "src/Chip.tsx": `
            export function Chip({ tone }: Props) {
              const chipClass = tone === 'warm'
                ? 'chip chip-warm'
                : 'chip chip-cool'
              return <span className={chipClass} />
            }
          `,
          "src/tabs.ts": `
            @Component({ template: '<nav [ngClass]="tabClasses()"></nav>' })
            export class Tabs {
              readonly tabClasses = computed(() => ({ tabs: true, 'tabs-dense': this.dense() }))
            }
          `,
        },
        [
          ".panel",
          ".panel--open",
          ".row",
          ".striped",
          ".chip-warm",
          ".chip-cool",
          ".tabs",
          ".tabs-dense",
          // A condition, not a class
          ".warm",
          // The name of the list is not a class either
          ".panelClasses",
        ],
      ),
    ).toEqual([".panelClasses", ".warm"]);
  });

  it("ember: handlebars inside and in place of the quotes", async () => {
    expect(
      await absent(
        {
          "src/sign-in.hbs": `
            <form id="sign-in" class="card {{if @open "is-open" "is-closed"}}">
              <input name="email" id={{concat "field-" @name}} />
              <li id="row-{{@row.id}}" class={{if @selected "is-selected"}}></li>
            </form>
          `,
        },
        [
          "#sign-in",
          ".card",
          ".is-open",
          ".is-closed",
          '[name="email"]',
          "#field-email",
          "#row-3",
          ".is-selected",
          "#absent",
        ],
      ),
    ).toEqual(["#absent"]);
  });

  it("pug: the id and classes written onto the tag", async () => {
    expect(
      await absent(
        {
          "src/Login.vue": `
            <template lang="pug">
            form#login.card(:class="{ 'is-open': open }")
              .field.field--wide
                input#email(name="email" type="email")
              button.btn.btn-primary(type="submit") Sign in
            </template>
          `,
          "src/page.pug": `
            main#page.layout
              h1.title Welcome
          `,
        },
        [
          "#login",
          ".card",
          ".is-open",
          ".field--wide",
          "#email",
          '[name="email"]',
          ".btn-primary",
          "#page",
          ".layout",
          ".title",
          ".absent",
        ],
      ),
    ).toEqual([".absent"]);
  });

  it("jquery's attr() and prop(), and an id in angular's host", async () => {
    expect(
      await absent(
        {
          "src/widget.js": `
            $('<div>').attr('id', 'jq-id').prop('name', 'jq-name')
            const user = users.find((u) => u.attr('role', 'admin'))
          `,
          "src/shell.ts": `
            @Component({
              selector: 'app-shell',
              host: { id: 'shell', class: 'shell-host' },
              template: '<ng-content />',
            })
            export class Shell {}
          `,
        },
        ["#jq-id", '[name="jq-name"]', "#shell", ".shell-host", "#admin"],
      ),
    ).toEqual(["#admin"]);
  });

  it("reads attributes handed over as an object", async () => {
    expect(
      await absent(
        {
          "src/Field.tsx": `
            const field = { id: 'spread-id', name: 'spread-name', className: 'spread-class' }
            const record = { id: 'record-7', name: 'Ada' }
            export function Field(props: Props) {
              const copy = { ...record }
              return <input {...field} {...props} />
            }
          `,
          "src/plain.ts": `
            export const a = React.createElement('div', { id: 'created-id', className: 'created-class' })
            export const b = h('input', { id: \`row-\${n}\`, name: 'h-name', class: ['h-class'] })
            export const c = h('div', { attrs: { id: 'vue2-id' } })
            export const d = createElement(Field, { htmlFor: 'for-id', id })
            $('<div>', { id: 'jq-made', class: 'jq-made-class' }).attr({ name: 'jq-attr-name' })
            Object.assign(el, { id: 'assigned-id', className: 'assigned-class' })
            // Not attributes: an object that is only data, and a method that is not Vue's h()
            api.post('/users', { id: 'posted-id' })
            chart.h({ id: 'chart-id' })
          `,
          "src/Bound.vue": `
            <script setup lang="ts">
            const attrs = reactive({ id: 'bound-id', name: 'bound-name' })
            </script>
            <template>
              <input v-bind="attrs" />
              <p v-bind="{ id: 'inline-id', class: 'inline-class' }" />
            </template>
          `,
          "src/Short.svelte": `
            <script>
              const id = 'short-id'
              const name = 'short-name'
            </script>
            <input {id} {name} />
            <p>{name}</p>
          `,
        },
        [
          "#spread-id",
          '[name="spread-name"]',
          ".spread-class",
          "#created-id",
          ".created-class",
          "#row-3",
          '[name="h-name"]',
          ".h-class",
          "#vue2-id",
          "#for-id",
          "#jq-made",
          ".jq-made-class",
          '[name="jq-attr-name"]',
          "#assigned-id",
          ".assigned-class",
          "#bound-id",
          '[name="bound-name"]',
          "#inline-id",
          ".inline-class",
          "#short-id",
          '[name="short-name"]',
          "#record-7",
          "#posted-id",
          "#chart-id",
        ],
      ),
    ).toEqual(["#chart-id", "#posted-id", "#record-7"]);
  });

  it("reads the attributes of a call however long its children run", async () => {
    const children = Array.from(
      { length: 300 },
      (_, index) => `h('span', {}, 'child number ${index}')`,
    ).join(", ");
    expect(children.length).toBeGreaterThan(8000);
    expect(
      await absent(
        {
          "src/render.ts": `
            export const page = () => h('div', { id: 'app-root', class: 'app-shell' }, [${children}])
            // What follows a call that has ended is not its attributes
            export const other = [h('p'), { id: 'not-an-attribute' }]
          `,
        },
        ["#app-root", ".app-shell", "#not-an-attribute"],
      ),
    ).toEqual(["#not-an-attribute"]);
  });

  it("accepts loosely what a stylesheet or a class list elsewhere names", async () => {
    const source = {
      "src/App.vue": `<template><div :class="look" /></template>
        <script setup>
        const LOOKS = { plain: 'look look-plain', fancy: 'look look-fancy' }
        </script>
        <style scoped>.in-style-block { color: red }</style>`,
      "src/styles/main.scss": `
        .from-sheet { color: red; &__part { color: blue } &--mod { color: green } }
        #sheet-id { color: #fff }
      `,
    };
    const asked = [
      ".look-fancy",
      ".in-style-block",
      ".from-sheet",
      ".from-sheet__part",
      ".other--mod",
      "#sheet-id",
      ".absent",
      "#fff",
    ];
    expect(await absent(source, asked, { strict: false })).toEqual([
      "#fff",
      ".absent",
    ]);
    // --strict only takes what is written on an element
    expect(await absent(source, asked)).toEqual([...asked].sort());
  });

  it("finds the page the app is mounted in, outside the source directory", async () => {
    expect(
      await missing({
        "index.html": `<body><div id="app-root" class="no-js"></div></body>`,
        "src/App.vue": `<template><div /></template>`,
        ...TEST(["#app-root", ".no-js", "#absent"]),
      }),
    ).toEqual(["#absent"]);
  });
});

describe("classes and ids from dependencies", () => {
  const files = {
    "package.json": JSON.stringify({
      dependencies: { vue: "*", "some-ui": "*", "@mui/material": "*" },
      devDependencies: { cypress: "*" },
    }),
    "src/App.vue": `<template><div /></template>`,
    "node_modules/some-ui/package.json": "{}",
    "node_modules/some-ui/dist/some-ui.css": `.ui-button, .ui-dialog__close:hover { color: red } #ui-portal { top: 0 }`,
    "node_modules/unrelated/package.json": "{}",
    "node_modules/unrelated/index.css": `.unrelated-class { color: red }`,
    "cypress/e2e/a.cy.ts": `
      cy.get('.ui-button')
      cy.get('.ui-dialog__close')
      cy.get('#ui-portal')
      cy.get('[class*="ui-dia"]')
      cy.get('.MuiButton-root')
      cy.get('.ui-gone')
      cy.get('.unrelated-class')
    `,
  };

  it("accepts what a direct dependency styles", async () => {
    expect(await missing(files)).toEqual([".ui-gone", ".unrelated-class"]);
  });

  it("does not under --strict", async () => {
    expect((await missing(files, { strict: true })).length).toBe(7);
  });

  it("remembers the answers", async () => {
    const cwd = project(files);
    const first = await check({ cwd });
    write(cwd, {
      "node_modules/some-ui/dist/some-ui.css": `.ui-gone { color: red }`,
    });
    // The lockfile hasn't changed, so the stylesheets are not read again
    const second = await check({ cwd });
    expect(selectors(second.missing)).toEqual(selectors(first.missing));
  });
});

describe("text", () => {
  const APP = {
    "src/App.vue": `
      <template>
        <h1>Your cart</h1>
        <button aria-label="Close dialog">×</button>
        <input placeholder="Search products" />
        <p>
          You have <strong>{{ count }}</strong> items
          left
        </p>
        <button>{{ $t('checkout.pay') }}</button>
      </template>
    `,
    "src/locales/en.json": `{ "checkout": { "pay": "Pay now", "greeting": "Welcome back, {name}!" } }`,
  };

  it("warns about text that is written nowhere", async () => {
    const result = await run({
      ...APP,
      "cypress/e2e/a.cy.ts": `
        cy.contains('Your cart')
        cy.contains('h1', 'Your basket')
        cy.contains('button', 'Pay now').click()
        cy.contains('Pay later')
        cy.get('button:contains("Your cart")')
        cy.get('[placeholder="Search products"]')
        cy.get('[aria-label="Open dialog"]')
        cy.contains(/your cart/i)
        cy.contains(42)
      `,
    });
    expect(result.missing).toEqual([]);
    expect(result.ok).toBe(true);
    expect(selectors(result.warnings)).toEqual([
      '"Open dialog"',
      '"Pay later"',
      '"Your basket"',
    ]);
    expect(result.warnings.every((finding) => finding.kind === "text")).toBe(
      true,
    );
    const report = formatReport(result);
    expect(report).toContain(
      "3 selectors not found in source (text: set to warn)",
    );
    expect(report).toContain('text "Pay later"');
    expect(report).toContain("3 warnings");
  });

  it("fails on it when asked to", async () => {
    const result = await run(
      { ...APP, "cypress/e2e/a.cy.ts": `cy.contains('Pay later')` },
      { selectors: { text: "error" } },
    );
    expect(result.ok).toBe(false);
    expect(selectors(result.missing)).toEqual(['"Pay later"']);
    expect(formatReport(result)).toContain(
      'text "Pay later" is not written in any source file',
    );
  });

  it("reads the queries of playwright and testing library", async () => {
    const result = await run({
      "package.json":
        '{"dependencies":{"vue":"*"},"devDependencies":{"@playwright/test":"*"}}',
      ...APP,
      "tests/a.spec.ts": `
        import { test, expect } from '@playwright/test'
        test('x', async ({ page }) => {
          await page.getByText('Your cart').click()
          await page.getByText('Gone text').click()
          await page.getByRole('heading', { name: 'Your cart' }).click()
          await page.getByRole('button', { name: 'Gone role name' }).click()
          await page.getByRole('button', { name: /pay now/i }).click()
          await page.getByRole('button').click()
          await page.getByLabel('Close dialog').click()
          await page.getByLabel('Gone label').click()
          await page.getByPlaceholder('Search products').fill('socks')
          await page.getByPlaceholder('Gone placeholder').fill('socks')
          await page.getByTitle('Gone title').click()
          await page.getByAltText('Gone alt').click()
          await page.locator('li').filter({ hasText: 'Gone filter' }).click()
          await page.locator('li', { hasText: 'Your cart' }).click()
          await page.locator('button:has-text("Gone pseudo")').click()
          await page.locator('text=Gone engine').click()
          await screen.findByText('Gone find')
          within(list).getAllByLabelText('Gone within')
          getByText(container, 'Gone standalone')
          await page.getByText(\`Welcome back, \${user.name}!\`).click()
          await page.getByText(\`Goodbye, \${user.name}\`).click()
          await page.getByText('You have 3 items left').click()
        })
      `,
    });
    expect(selectors(result.warnings)).toEqual([
      '"Gone alt"',
      '"Gone engine"',
      '"Gone filter"',
      '"Gone find"',
      '"Gone label"',
      '"Gone placeholder"',
      '"Gone pseudo"',
      '"Gone role name"',
      '"Gone standalone"',
      '"Gone text"',
      '"Gone title"',
      '"Gone within"',
      '"Goodbye, *"',
    ]);
  });

  it("reads the text forms of selenium, webdriverio and testcafe", async () => {
    const result = await run(
      {
        ...APP,
        "e2e/a.spec.ts": `
          driver.findElement(By.linkText('Your cart'))
          driver.findElement(By.partialLinkText('Gone link'))
          driver.findElement(By.xpath('//button[text()="Gone xpath"]'))
          $('=Gone wdio link')
          $('h1=Your cart')
          $('button*=Gone wdio')
          $('aria/Gone aria')
          Selector('button').withText('Gone testcafe')
          Selector('h1').withExactText('Your cart')
        `,
      },
      { tests: ["e2e/**/*.ts"] },
    );
    expect(selectors(result.warnings)).toEqual([
      '"Gone aria"',
      '"Gone link"',
      '"Gone testcafe"',
      '"Gone wdio link"',
      '"Gone wdio"',
      '"Gone xpath"',
    ]);
  });

  it("leaves out text the test supplies itself", async () => {
    const result = await run({
      ...APP,
      "cypress/fixtures/todos.json": `[{ "title": "Walk the dog" }]`,
      "cypress/e2e/a.cy.ts": `
        cy.get('input').type('Buy milk{enter}')
        cy.contains('Buy milk')
        cy.intercept('/api/user', { body: { name: 'Ada Lovelace' } })
        cy.contains('Ada Lovelace')
        cy.intercept('/api/todos', { fixture: 'todos.json' })
        cy.contains('Walk the dog')
        cy.contains('Never supplied')
      `,
    });
    expect(selectors(result.warnings)).toEqual(['"Never supplied"']);
  });

  it("tells a different case apart only under --strict", async () => {
    const files = {
      ...APP,
      "cypress/e2e/a.cy.ts": `cy.contains('YOUR CART')\ncy.contains('items You have')`,
    };
    expect(selectors((await run(files)).warnings)).toEqual([]);
    expect(selectors((await run(files, { strict: true })).warnings)).toEqual([
      '"YOUR CART"',
      '"items You have"',
    ]);
  });

  it("can be turned off, ignored and declared", async () => {
    const files = {
      ...APP,
      "cypress/e2e/a.cy.ts": `cy.contains('Gone one')\ncy.contains('Gone two')\ncy.contains('Gone three')`,
    };
    const off = await run(files, { selectors: { text: "off" } });
    expect(off.warnings).toEqual([]);
    expect(off.stats.uses).toBe(0);
    const partly = await run(files, {
      ignore: ['"Gone one"'],
      extraPatterns: ['"Gone t*"'],
    });
    expect(selectors(partly.warnings)).toEqual([]);
    expect(partly.stats.ignored).toBe(1);
  });

  it("remembers answers, and looks again where files changed", async () => {
    const cwd = project({
      ...APP,
      "cypress/e2e/a.cy.ts": `cy.contains('Your cart')\ncy.contains('Coming soon')`,
    });
    expect(selectors((await check({ cwd })).warnings)).toEqual([
      '"Coming soon"',
    ]);
    // Nothing changed: same answers, no file read again
    const again = await check({ cwd });
    expect(selectors(again.warnings)).toEqual(['"Coming soon"']);
    expect(again.stats.cacheMisses).toBe(0);

    write(cwd, { "src/New.vue": `<template><p>Coming soon</p></template>` });
    expect(selectors((await check({ cwd })).warnings)).toEqual([]);

    // The file that held a text loses it
    write(cwd, { "src/App.vue": `<template><h1>Your basket</h1></template>` });
    expect(selectors((await check({ cwd })).warnings)).toEqual(['"Your cart"']);
  });
});

describe("test attributes named outside of a selector", () => {
  it("reads playwright's engine form and attribute assertions", async () => {
    expect(
      await missing({
        "package.json":
          '{"dependencies":{"vue":"*"},"devDependencies":{"@playwright/test":"*"}}',
        "src/App.vue": `<template><div data-testid="present" /></template>`,
        "tests/a.spec.ts": `
          import { test, expect } from '@playwright/test'
          test('x', async ({ page }) => {
            await page.locator('data-testid=present').click()
            await page.locator('data-testid=gone-engine').click()
            await expect(page.locator('div')).toHaveAttribute('data-testid', 'gone-attribute')
            await expect(page.locator('[data-testid="gone-once"]')).toBeVisible()
            await expect(page.getByTestId(/^gone-row-\\d+$/)).toHaveCount(2)
            await expect(page.getByTestId(/pres/)).toHaveCount(1)
          })
        `,
      }),
    ).toEqual(["gone-attribute", "gone-engine", "gone-once", "gone-row-*"]);
  });
});

describe("markup a test renders itself", () => {
  it("counts as rendered", async () => {
    const result = await run(
      {
        "package.json":
          '{"dependencies":{"react":"*"},"devDependencies":{"vitest":"*"}}',
        "src/Button.tsx": `export const Button = (props) => <button {...props} />`,
        "src/Button.test.tsx": `
          it('renders', () => {
            render(<Button data-testid="inline-save" id="inline-id" className="inline-class">Inline label</Button>)
            screen.getByTestId('inline-save')
            screen.getByTestId('inline-gone')
            container.querySelector('#inline-id')
            container.querySelector('.inline-class')
            container.querySelector('.inline-gone-class')
            screen.getByText('Inline label')
          })
        `,
      },
      { tests: ["src/**/*.test.tsx"], source: ["src/**/*.tsx"] },
    );
    expect(selectors(result.missing)).toEqual([
      ".inline-gone-class",
      "inline-gone",
    ]);
    expect(result.warnings).toEqual([]);
    expect(result.unused).toEqual([]);
  });
});
