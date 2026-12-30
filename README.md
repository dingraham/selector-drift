# selector-drift

[![npm](https://img.shields.io/npm/v/selector-drift)](https://www.npmjs.com/package/selector-drift)
[![CI](https://github.com/dingraham/selector-drift/actions/workflows/ci.yml/badge.svg)](https://github.com/dingraham/selector-drift/actions/workflows/ci.yml)
[![license](https://img.shields.io/github/license/dingraham/selector-drift)](LICENSE)

Find test selectors that no longer match your frontend, without running a test.

Someone renames a test id in a component:

```diff
  // src/components/LoginForm.tsx
- <button data-testid="login-submit-btn">Sign in</button>
+ <button data-testid="login-submit-button">Sign in</button>
```

The Playwright test still asks for the old one:

```ts
// e2e/login.spec.ts
await page.getByTestId("login-submit-btn").click();
```

Nothing ties those two strings together, so nothing fails until the end-to-end suite runs, and
there the failure is a locator timing out. `selector-drift` reads your tests and your source and
fails the commit that broke them:

```
✖ 1 selector used in tests but not found in source

  e2e/login.spec.ts:8:14
    getByTestId("login-submit-btn")
    → "login-submit-btn" is not rendered by any source file
      did you mean "login-submit-button"? (src/components/LoginForm.tsx:9)

412 selector uses in 38 test files (playwright), 1,204 source files (react)
187 selectors: 186 matched (164 exact, 17 pattern, 5 loose) · 1 missing · 5 uses skipped (--verbose to list)
Done in 84ms (1,240 cached, 2 analysed)
```

It works the same for an id, a class, a `name` attribute or the label on a button, and for
[Cypress](#cypress), Selenium and [every other framework below](#test-frameworks).

- **Zero config**: your test framework and frontend are detected from `package.json`. Playwright's
  [`testDir`][pw-testdir] and [`testIdAttribute`][pw-testid] and Cypress's
  [`specPattern`][cy-specpattern] are read from the config files you already have
- **Playwright and Cypress in depth**: `getByTestId`, `getByRole` and `locator`, `cy.get` and
  `cy.contains`, page objects, fixtures and custom commands. See [Playwright](#playwright) and
  [Cypress](#cypress)
- **Every other common stack**: Selenium, WebdriverIO, Testing Library and
  [the rest](#test-frameworks), against React, Vue, Angular and [the rest](#frontends), with tests
  in JavaScript, TypeScript, [Java, Python, C# or Ruby](#tests-in-java-kotlin-python-c-and-ruby)
- **Every kind of selector**: [test attributes](#test-attributes),
  [ids and classes](#ids-and-classes), [`name` attributes](#name) and [visible text](#text)
- **Fast**: about 100 ms on 1,800 files, so it fits in a [pre-commit hook](#pre-commit)
- **Follows your helpers**: page objects, `el('save')` and custom commands,
  [with no setup](#your-own-helpers)
- **Actionable**: file, line and a "did you mean" for every finding
- **Both directions**: also lists [test attributes that no test selects](#unused-attributes)

## Contents

- **Get started**: [Quick start](#quick-start) for [Playwright](#playwright),
  [Cypress](#cypress) and [other stacks](#any-other-stack) ·
  [Pre-commit and CI](#run-it-on-every-commit) · [Reading the report](#reading-the-report)
- **What it checks**: [Supported frameworks](#what-is-supported) · [Monorepos](#monorepos) ·
  [What it finds](#what-it-finds) · [Selector kinds](#selector-kinds) ·
  [Unused attributes](#unused-attributes)
- **Reference**: [Command line](#command-line) · [Configuration](#configuration) ·
  [Other languages](#tests-in-java-kotlin-python-c-and-ruby) · [API](#api)
- **Help**: [Troubleshooting](#troubleshooting) · [Limitations](#limitations) ·
  [Contributing](#contributing)

## Quick start

```sh
npm install --save-dev selector-drift
npx selector-drift
```

Requires Node.js 22 or later.

That is the whole setup for a project laid out the usual way. Your test framework and frontend are
detected from `package.json`, the folders each one normally uses are searched, and a
[report](#reading-the-report) is printed. The command exits 1 when a selector is missing.

What is picked up depends on your stack.

### Playwright

Detected when `@playwright/test` or `playwright` is in `package.json`. Test files come from
[`testDir`][pw-testdir] in `playwright.config`, each project's included (without one: `tests/`,
`e2e/` and `playwright/`), and a custom [`testIdAttribute`][pw-testid] is
[picked up too](#test-attributes).

| In your test                                                                                                                           | Checked as                                                  |
| -------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- |
| `page.getByTestId('save')`, `page.locator('[data-testid="save"]')`                                                                     | [Test attribute](#test-attributes) `save`                   |
| `page.locator('#save')`, `page.locator('.menu.open')`                                                                                  | [Id](#ids-and-classes) `#save`, classes `.menu` and `.open` |
| `page.locator('input[name="email"]')`                                                                                                  | [`name`](#name) `[name="email"]`                            |
| `page.getByRole('button', { name: 'Sign in' })`, `getByText()`, `getByLabel()`, `getByPlaceholder()`, `getByAltText()`, `getByTitle()` | [Text](#text) `"Sign in"`                                   |
| `page.locator('li', { hasText: 'Milk' })`, `.filter({ hasText: 'Milk' })`                                                              | Text `"Milk"`                                               |
| `expect(locator).toHaveClass('open')`, `toContainClass()`, `toHaveId()`, `toHaveAttribute('name', 'email')`                            | Class `.open`, id, `name`                                   |
| `page.locator('xpath=//*[@id="save"]')`, `page.locator('css=#save')`                                                                   | Id `#save`                                                  |
| `page.frameLocator('#checkout')`, `page.waitForSelector('.menu')`, `page.click('#save')`                                               | Ids and classes, the same way                               |
| ``page.getByTestId(`todo-${id}`)``, `page.getByTestId(/todo-\d+/)`                                                                     | The patterns `todo-*` and `*todo-*`                         |

[Page objects][pw-pom] are followed, whether a test constructs one or is handed it as a
[fixture][pw-fixtures]. So are [helper functions](#your-own-helpers).

```ts
// e2e/pages/TodoPage.ts
export class TodoPage {
  constructor(private readonly page: Page) {}

  item(id: number) {
    return this.page.getByTestId(`todo-${id}`);
  }
}

// e2e/todo.spec.ts, with `todo` handed in as a fixture
test("adds a todo", async ({ todo }) => {
  await expect(todo.item(1)).toBeVisible(); // checked as "todo-1"
});
```

A `testDir` that is computed, is `.` or points outside the project is not used: set
[`tests`](#tests) instead.

### Cypress

Detected when `cypress` is in `package.json`. Test files come from `cypress/` and `src/**/*.cy.*`,
plus [`specPattern`][cy-specpattern] from `cypress.config`. `data-cy`, `data-test` and
`data-testid` are among the [built-in test attributes](#test-attributes).

| In your test                                                                                           | Checked as                                                        |
| ------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- |
| `cy.get('[data-cy="save"]')`, `cy.get('[data-cy^="row-"]')`                                            | [Test attribute](#test-attributes) `save`, the pattern `row-*`    |
| `cy.get('#save')`, `.find('.menu')`, `.children('.item')`, `.closest('.card')`                         | [Id](#ids-and-classes) `#save`, classes `.menu`, `.item`, `.card` |
| `cy.get('input[name="email"]')`                                                                        | [`name`](#name) `[name="email"]`                                  |
| `cy.contains('Sign in')`, `cy.contains('button', 'Sign in')`                                           | [Text](#text) `"Sign in"`                                         |
| `.should('have.class', 'open')`, `.should('have.id', 'save')`, `.should('have.attr', 'name', 'email')` | Class `.open`, id `#save`, `name`                                 |
| `cy.getBySel('save')`, `el('save')`                                                                    | Test attribute `save`, through your command or helper             |
| `cy.findByTestId('save')`, `cy.findByRole('button', { name: 'Sign in' })`                              | [Cypress Testing Library][cy-testing-library] queries             |
| `cy.xpath('//*[@data-cy="save"]')`                                                                     | Test attribute `save`                                             |

[Custom commands][cy-commands] and [helper functions](#your-own-helpers) are followed to the
selector they build:

```ts
// cypress/support/commands.ts
Cypress.Commands.add("getBySel", (name) => cy.get(`[data-cy=${name}]`));

// cypress/e2e/login.cy.ts
cy.getBySel("login-submit").click(); // checked as "login-submit"
```

### Any other stack

Selenium, WebdriverIO, Testing Library and the other [test frameworks](#test-frameworks) work the
same way: install, run. So do projects with no `package.json`, such as a server-rendered app
tested from [Java, Python, C# or Ruby](#tests-in-java-kotlin-python-c-and-ruby): see
[Everything else](#everything-else) for where files are looked for.

Files somewhere else? Set [`tests`](#tests) and [`source`](#source) in the
[configuration](#configuration).

[↑ Back to contents](#contents)

## Run it on every commit

The check needs no browser and no running app, so it can run long before the end-to-end suite
does.

### Pre-commit

With [husky](https://typicode.github.io/husky/):

```sh
# .husky/pre-commit
npx selector-drift --max-time 2000
```

With [lint-staged](https://github.com/lint-staged/lint-staged):

```json
{
  "lint-staged": {
    "{src,e2e,tests,cypress}/**/*": "selector-drift --max-time 2000"
  }
}
```

[`--max-time`](#cli-max-time) exits 0 if the check runs over its budget, so the hook never holds
up a commit. The whole project is checked every time, whichever files lint-staged passes along;
unchanged files come from a cache. [`--no-cache`](#cli-no-cache) turns the cache off.

### CI

```yaml
- run: npx selector-drift
```

Put it ahead of the end-to-end job: drift then fails in seconds instead of after a full browser
run. Leave [`--max-time`](#cli-max-time) off here, so a slow run still gives an answer. To fail
the build on test attributes that no test selects as well, add
[`--unused error`](#cli-unused).

[↑ Back to contents](#contents)

## Reading the report

Findings come first, as in the example at the top. Warnings and a summary follow:

```
⚠ 1 selector not found in source (text: set to warn)

  e2e/filters.spec.ts:9:21  text "Archive all"

24 selector uses in 5 test files (playwright), 6 source files (react)
19 selectors: 16 matched (11 exact, 4 pattern, 1 loose) · 2 missing · 1 warning · 1 use skipped (--verbose to list)
2 test attributes in source not selected by any test (--verbose to list)
Done in 31ms (9 cached, 2 analysed)
```

| In the report                                | What it means                                                                                                                                         |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `✖ … could not be read`                      | Test files with a syntax error. Their selectors were not checked, so the check fails. Leave a file that is not a test out with [`exclude`](#exclude)  |
| `✖ … not found in source`                    | Selectors that no source file renders. These fail the check. `in 5 places` is added when one is used more than once                                   |
| `⚠ … not found in source`                    | The same, for a [kind set to `warn`](#selector-kinds): reported, never fails. The first 10 are listed, and [`--verbose`](#cli-verbose) lists them all |
| `⚠ … none could be checked`                  | Every use was skipped or ignored, so the run passed without verifying anything                                                                        |
| `selector uses`                              | Places in your tests where a selector is used                                                                                                         |
| `selectors`                                  | The different selectors those places ask for, each counted once. `matched`, `missing` and `warning` add up to it                                      |
| `(playwright)`, `(react)`                    | What was [detected](#what-is-supported), [workspace packages](#monorepos) included. `custom` when you set [`tests`](#tests) or [`source`](#source)    |
| `exact`, `pattern`, `loose`                  | [How each match was made](#how-a-match-is-decided)                                                                                                    |
| `uses skipped`                               | Uses whose value only exists at runtime, so there was nothing to check. [`--verbose`](#cli-verbose) lists them                                        |
| `ignored`                                    | Selectors left alone by [`ignore`](#ignore)                                                                                                           |
| `test attributes … not selected by any test` | [Unused attributes](#unused-attributes)                                                                                                               |
| `cached`, `analysed`                         | Files reused from the cache, and files read on this run. See [`--no-cache`](#cli-no-cache)                                                            |

What the command exits with is under [Exit codes](#exit-codes).

[↑ Back to contents](#contents)

## What is supported

A project with several of these, such as Playwright and Cypress side by side, gets all of them.
Detection reads `dependencies`, `devDependencies` and `peerDependencies`.

### Test frameworks

| Framework           | Detected from                                                                                                                          | Test files searched                                                                    |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Playwright          | `@playwright/test`, `playwright`                                                                                                       | [`testDir`][pw-testdir] from `playwright.config`, or `tests/`, `e2e/`, `playwright/`   |
| Cypress             | `cypress`                                                                                                                              | `cypress/`, `src/**/*.cy.*`, and [`specPattern`][cy-specpattern] from `cypress.config` |
| WebdriverIO         | `webdriverio`, `@wdio/cli`                                                                                                             | `test/`, `tests/`, `e2e/`, `features/`                                                 |
| Selenium            | `selenium-webdriver`                                                                                                                   | `test/`, `tests/`, `e2e/`                                                              |
| Puppeteer           | `puppeteer`, `puppeteer-core`, `jest-puppeteer`                                                                                        | `test/`, `tests/`, `e2e/`, `__tests__/`                                                |
| TestCafe            | `testcafe`                                                                                                                             | `test/`, `tests/`, `e2e/`, `testcafe/`                                                 |
| Nightwatch          | `nightwatch`                                                                                                                           | `test/`, `tests/`, `e2e/`, `nightwatch/`                                               |
| Detox               | `detox`                                                                                                                                | `e2e/`                                                                                 |
| Testing Library     | `@testing-library/dom`, `/react`, `/vue`, `/angular`, `/svelte`, `/preact`, `/user-event` or `/jest-dom`, and the Solid and Qwik ports | `src/**/*.{test,spec}.*`, `__tests__/`, `test/`, `tests/`                              |
| Vue Test Utils      | `@vue/test-utils`                                                                                                                      | Same as Testing Library                                                                |
| Vitest browser mode | `@vitest/browser`, its Playwright and WebdriverIO providers, `vitest-browser-react`, `-vue` or `-svelte`                               | Same as Testing Library                                                                |
| Angular `TestBed`   | `@angular/core` together with `karma`, `jasmine-core`, `@angular/build` or `@angular-devkit/build-angular`                             | `src/**/*.spec.ts`                                                                     |
| Ember (QUnit)       | `ember-qunit`, `ember-mocha`, `@ember/test-helpers`                                                                                    | `tests/`, including `.gjs` and `.gts` files                                            |

Tests written in [Java, Kotlin, Python, C# and Ruby](#tests-in-java-kotlin-python-c-and-ruby) are
read too: Playwright, Selenium, Selenide and Capybara.

### Frontends

| Framework           | Detected from                                                                      | Source files searched                                                         |
| ------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| React, Preact       | `react`, `preact`                                                                  | `src/`                                                                        |
| Next.js             | `next`                                                                             | `src/`, `app/`, `components/`, `pages/`, `ui/`, `features/`, `lib/`           |
| React Router, Remix | `@react-router/dev`, `@remix-run/react`                                            | `app/`, `src/`                                                                |
| React Native, Expo  | `react-native`, `expo`                                                             | `src/`, `app/`, `components/`, `screens/`, `App.*`                            |
| Vue                 | `vue`                                                                              | `src/`                                                                        |
| Nuxt                | `nuxt`                                                                             | `src/`, `app/`, `components/`, `pages/`, `layouts/`, `composables/`, `utils/` |
| Angular             | `@angular/core`                                                                    | `src/`                                                                        |
| Svelte, SvelteKit   | `svelte`, `@sveltejs/kit`                                                          | `src/`                                                                        |
| Solid, Qwik, Lit    | `solid-js`; `@builder.io/qwik`, `@qwik.dev/core`; `lit`, `lit-element`, `lit-html` | `src/`                                                                        |
| Astro               | `astro`                                                                            | `src/`                                                                        |
| Ember               | `ember-source`                                                                     | `app/`, `addon/`, `tests/dummy/app/`                                          |

Files under these folders that are not app code are left out: tests (`*.spec.*`, `*.test.*`,
`*.cy.*`, `__tests__/`), stories, mocks, type declarations and build output (`dist/`, `build/` and
`coverage/` at the root of a project or package).

### Everything else

When `package.json` names none of these, or there is no `package.json` at all, the usual places
are searched instead. That covers a server-rendered app with a test suite in another language:

- **Tests**: `cypress/`, `e2e/`, `tests/`, `test/`; for other languages also `spec/`, `features/`
  and `src/test/`. Python tests are found beside what they test: any `tests/` folder, and any
  `tests.py`, `test_*.py` or `*_test.py`
- **Source**: `src/`, and the template folders `templates/` (Django, Flask, Symfony), `app/views/`
  (Rails), `resources/views/` (Laravel), `Views/`, `Pages/` and `Components/` (ASP.NET, Blazor).
  A `templates/` folder counts wherever it is, so each Django app and Flask blueprint has its own
- **Form classes**: every `.py` file, and `.php` under `src/`, for
  [the forms they declare](#forms-written-out-whole)

Templates are read whatever they are written in: HTML, ERB, HAML, Slim, Jinja, Twig, Blade, Razor,
JSP, Handlebars, EJS and Pug.

Installed code is left out: a Python virtual environment, `site-packages/`, and a `vendor/` or
`target/` folder at the root.

Files anywhere else are named with [`tests`](#tests) and [`source`](#source).

### Monorepos

Run the check in the package that holds the tests, from its folder or with
[`--cwd`](#cli-cwd), or at the root of the workspace. Packages are read from `workspaces` in
`package.json` or from `pnpm-workspace.yaml`; nothing has to be installed.

| Run in                 | Source read                                                                          |
| ---------------------- | ------------------------------------------------------------------------------------ |
| A package (`apps/web`) | Its own, plus every workspace package it depends on, and the ones those depend on    |
| The workspace root     | Every package of the workspace. Tests are [detected](#test-frameworks) from the root |

```sh
npx selector-drift --cwd apps/web
```

A package is read whole, apart from its own tests. The summary counts them:
`(react + 3 workspace packages)`. Setting [`source`](#source) turns this off, and is how to reach
code no `package.json` ties to the app:

```js
export default defineConfig({
  tests: ["e2e/**/*.ts"],
  source: ["../web/src/**/*.{ts,tsx}", "../../packages/ui/**/*.tsx"],
});
```

[↑ Back to contents](#contents)

## What it finds

### In tests

| Selector               | Examples                                                                                                     |
| ---------------------- | ------------------------------------------------------------------------------------------------------------ |
| Test attributes        | `page.getByTestId('save')`, `cy.get('[data-test="save"]')`, `$('[data-test^="row-"]')`                       |
| Ids and classes        | `page.locator('.menu.open')`, `cy.get('#save')`, `By.id('save')`                                             |
| `name` attributes      | `page.locator('input[name="email"]')`, `$('input[name="email"]')`, `By.name('email')`                        |
| Text and labels        | `page.getByRole('button', { name: 'Sign in' })`, `cy.contains('Sign in')`, `$('=Sign in')`                   |
| Assertions             | `toHaveClass('open')`, `.should('have.attr', 'name', 'email')`                                               |
| XPath                  | `page.locator('xpath=//*[@id="save"]')`, `cy.xpath('//*[@id="save"]')`, `By.xpath('//*[@data-test="save"]')` |
| Selectors kept as data | `{ selector: '#menu' }`, Nightwatch page-object `elements`, `{ css: '#save' }`                               |
| Your own helpers       | `todoPage.item(3)`, `cy.getBySel('save')`, `el('save')`                                                      |

Each framework is read in its own idiom. [Playwright](#playwright) and [Cypress](#cypress) are
listed in full above. Elsewhere: `wrapper.find('.menu')` and
`expect(wrapper.classes()).toContain('open')` in Vue Test Utils, `By.css('.menu')` and
`nativeElement.querySelector('#save')` in Angular specs, `click('[data-test-save]')` and
`assert.dom('.menu').hasClass('open')` in Ember, `element(by.id('save'))` in Detox.

A value read off an element is checked too: `expect(el.className).toContain('open')`,
`expect(el.getAttribute('name')).toBe('email')`. A syntax tree or an XML node has a `className` and
a `getAttribute()` of its own, so these two are only read in a test that works with a page: one
that imports a DOM or browser testing library, or uses `document`, `render()` or `querySelector()`.

> There are many ways to write tests. If yours uses a pattern that isn't picked up,
> [open an issue](https://github.com/dingraham/selector-drift/issues) or
> [contribute it](#contributing).

### Your own helpers

Helpers need no setup. Any function that builds a selector from a parameter is recognised, whatever
it is called: a [page object method](#playwright), a function, a function built on a function, a
custom command.

```ts
// Playwright
export const byId = (page: Page, id: string) => page.getByTestId(id);
export const card = (page: Page, name: string) => byId(page, `${name}-card`);

// Cypress
export const el = (name: string) => cy.get(`[data-test="${name}"]`);
Cypress.Commands.add("getBySel", (name) => cy.get(`[data-test=${name}]`));
```

| The value is          | Example                                              | Checked as                          |
| --------------------- | ---------------------------------------------------- | ----------------------------------- |
| Written out           | `todoPage.item(3)`, `card(page, 'revenue')`          | `todo-3`, `revenue-card`            |
| Kept somewhere else   | A constant, an enum, an object, an import, a ternary | Each value it can be                |
| One of a list         | A loop over an array, the table of an `it.each`      | Every value in the list             |
| Partly dynamic        | ``page.getByTestId(`row-${id}`)``                    | The pattern `row-*`                 |
| A regular expression  | `page.getByTestId(/todo-\d+/)`                       | The pattern `*todo-*`               |
| Only known at runtime | `page.getByTestId(await nextId())`                   | Counted as skipped, never a failure |

Imports are followed to the file they name, `require` included: relative paths, `paths` and
`baseUrl` from `tsconfig.json` or `jsconfig.json`, the `@/` and `~/` conventions, and packages of
the same workspace. A helper, page object or constants file kept outside your test folders is read
all the same.

[`--verbose`](#cli-verbose) lists every skipped selector. A helper that can't be detected, such as
one from an npm package, goes under [`helpers`](#helpers). A function that changes the value on
the way, such as lower-casing it, goes under [`transforms`](#transforms).

### In source

Attributes are read wherever a framework lets you write them:

| Written as         | Examples                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------- |
| Plain attributes   | `<button id="save" class="btn primary" name="save" data-test="save">`                                   |
| JSX                | `data-testid={id}`, `className={clsx('menu', { open })}`, `htmlFor="email"`                             |
| Bound attributes   | `:data-test`, `:class="{ open }"`, `[attr.data-test]`, `[class.open]`, `class:open`                     |
| Objects            | `createElement('div', { id: 'main' })`, `<input {...field} />`, `v-bind="attrs"`                        |
| The DOM            | `el.id = 'main'`, `classList.add('open')`, `setAttribute('data-test', 'save')`                          |
| Form libraries     | `register('email')`, `formControlName="email"`                                                          |
| Template shorthand | `form#login.card` in Pug, HAML and Slim                                                                 |
| Server-side forms  | `f.text_field :email`, `{{ form.email }}`, `asp-for="Email"`: see [below](#server-side-form-helpers)    |
| Form classes       | `email = forms.EmailField()`, `->add('email', EmailType::class)`: see [below](#forms-written-out-whole) |
| Interpolation      | `id="row-{{ id }}"`, `id="row-{id}"`, ``:id="`row-${id}`"``: each checked as `row-*`                    |
| Shared test ids    | `data-testid={TEST_IDS.save}` and `{...testId('save')}`, with either one imported from another file     |

Markup inside a comment is not read.

### How a match is decided

Each selector from a test is matched against source in three tiers, and the
[report](#reading-the-report) counts each:

| Tier    | Meaning                       | Example in source                                     |
| ------- | ----------------------------- | ----------------------------------------------------- |
| exact   | Written on an element         | `<button data-testid="save">`                         |
| pattern | Composed on an element        | ``data-testid={`${id}-card`}`` matches `revenue-card` |
| loose   | Appears as a string elsewhere | `const SAVE = "save"` in a constants file             |

The pattern tier is how shared components work: a `Card` that appends `-card` to the id it is given
matches every `*-card` selector. The loose tier avoids failing on values that reach the element
through props or shared constants; a string that is the value of another attribute, such as
`type="submit"` or an `href`, does not count. [`--strict`](#cli-strict) turns the loose tier off.

[↑ Back to contents](#contents)

## Selector kinds

Test attributes are the selectors least likely to drift, but few suites use nothing else. Every
kind is checked, each at its own level:

| Kind                               | In reports       | Default | Found in source as                                     |
| ---------------------------------- | ---------------- | ------- | ------------------------------------------------------ |
| [Test attribute](#test-attributes) | `save`           | `error` | `data-testid="save"`, `testID="save"`                  |
| [Id](#ids-and-classes)             | `#save`          | `error` | `id="save"`, `:id`, `[id]`, `<label for="save">`       |
| [Class](#ids-and-classes)          | `.menu`          | `error` | `class="menu"`, `className`, `:class`, `clsx('menu')`  |
| [`name`](#name)                    | `[name="email"]` | `error` | `name="email"`, `:name`, `[name]`, `register('email')` |
| [Text](#text)                      | `"Sign in"`      | `warn`  | The text itself, in a component or a translation file  |

`error` fails the check, `warn` reports without failing and `off` stops looking. Change a level
with [`selectors`](#selectors):

```js
export default defineConfig({
  selectors: { class: "warn", text: "off" },
});
```

Test attributes are always checked. To leave single selectors alone instead of a whole kind, use
[`ignore`](#ignore).

### Test attributes

`data-test`, `data-testid`, `data-test-id`, `data-cy` and `data-qa` are checked out of the box.

A custom attribute for `getByTestId()` is picked up from wherever you set it, and added to those
five:

| Set in                               | As                                                                         |
| ------------------------------------ | -------------------------------------------------------------------------- |
| `playwright.config`                  | [`use: { testIdAttribute: 'data-pw' }`][pw-testid]                         |
| A Playwright setup file              | [`selectors.setTestIdAttribute('data-pw')`][pw-settestid]                  |
| `conftest.py`                        | [`playwright.selectors.set_test_id_attribute("data-pw")`][pw-settestid-py] |
| A Jest, Vitest or Cypress setup file | [`configure({ testIdAttribute: 'data-pw' })`][tl-configure]                |
| `vitest.config` (browser mode)       | [`browser: { locators: { testIdAttribute: 'data-pw' } }`][vitest-testid]   |

A setup file is one your Jest, Vitest or Playwright config names, a file with `setup` or `conftest`
in its name, or anything in `cypress/support/`.

Any other attribute goes under [`attributes`](#attributes).

Two more forms are read as test attributes:

- **React Native's `testID`**, which is what Detox's `by.id()` selects.
- **Attributes named after the element**, the style of
  [ember-test-selectors](https://github.com/mainmatter/ember-test-selectors):
  `<button data-test-save>` selected by `[data-test-save]`, or with a value,
  `data-test-field="email"`. They are reported as they are written: `[data-test-save]`. An Ember
  project has this without asking. Anywhere else, add `"data-test-*"` to
  [`attributes`](#attributes); without it a selector such as `[data-test-state="open"]` is left
  alone.

### Ids and classes

Read wherever each framework writes them: static and bound attributes, class objects and arrays,
`[class.open]`, `class:open`, `classList`, `clsx`/`cva`-style calls, class lists kept in a
variable of the same file, and attributes passed as an object.

A class or id that only a stylesheet names is a loose match. So is one that a direct dependency
styles or renders, such as `.ant-btn` or `.MuiButton-root`; no need to list those.

### `name`

Angular's `formControlName` is checked like `name`, as `[formcontrolname="email"]`. Fields
registered with a form library, such as React Hook Form's `register('email')`, count as rendering
that name.

### Text

Text is searched for across your source and translation files (`locales/`, `i18n/`, `messages/`,
`config/locales/` and the like). It warns by default because text also comes from an API, and a
warning there is not drift.

Text a test types in, mocks or renders itself is left out, and so is text in an assertion such as
`toHaveText()`.

### Not checked

Tags, states and positions say nothing about your source and are skipped: `button`,
`:first-child`, `[type="submit"]`, `[aria-expanded="true"]`. So is what a selector rules out, as
in `:not(.hidden)`.

Selectors for a document that is not your app's are left alone: those inside a Playwright frame
(`frameLocator()`, `contentFrame()`) or a `cy.origin()` block. The selector for the frame itself
is checked.

A selector list asks for any one of its parts: `.menu, .nav` passes when either is rendered, and
each is reported when neither is. A list that mixes kinds is checked one kind at a time, so in
`[data-test="a"].legacy, [data-test="b"]` the class `.legacy` has to exist whichever of the two
is rendered.

A value compared without regard to case, `[data-test="save" i]`, is counted as skipped.

[↑ Back to contents](#contents)

## Unused attributes

Test attributes in source that no test selects are counted in the summary and listed with
[`--verbose`](#cli-verbose):

```
3 test attributes in source not selected by any test

  src/components/Filters.tsx:2   filter-all
  src/components/TodoItem.tsx:4  todo-toggle
  src/components/Card.tsx:8      *-card-title
```

What happens next is set with [`--unused`](#cli-unused) on the command line or
[`unused`](#unused) in the config:

| Mode             | Behaviour                     |
| ---------------- | ----------------------------- |
| `warn` (default) | Reported, never fails         |
| `error`          | Reported, and the check fails |
| `off`            | Not checked                   |

To keep an attribute that no test selects, mark it with an [ignore comment](#ignore-comments):

```html
<!-- selector-drift-ignore: read by the analytics script -->
<button data-testid="checkout-cta">Buy</button>
```

Or leave a whole family alone with [`ignore`](#ignore).

[↑ Back to contents](#contents)

## Command line

```sh
npx selector-drift [options]
```

### Flags

| Flag                                         | What it does                                                                                                                                                                                          | Default                                   |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| <a id="cli-config"></a>`-c, --config <file>` | Read this [config file](#the-config-file)                                                                                                                                                             | `selector-drift.config.{mjs,js,cjs,json}` |
| <a id="cli-cwd"></a>`--cwd <dir>`            | Use this folder as the project root: where `package.json`, the config file and every glob are looked up from                                                                                          | The current directory                     |
| <a id="cli-strict"></a>`--strict`            | Only accept values written on an element, not strings elsewhere: no [loose matches](#how-a-match-is-decided). Same as [`strict`](#strict)                                                             | Off                                       |
| <a id="cli-unused"></a>`--unused <mode>`     | What to do about [test attributes no test selects](#unused-attributes): `warn`, `error` or `off`. Same as [`unused`](#unused)                                                                         | `warn`                                    |
| <a id="cli-verbose"></a>`--verbose`          | Also list skipped selectors, every warning instead of the first 10, [unused attributes](#unused-attributes) and source patterns too dynamic to match on                                               | Off                                       |
| <a id="cli-json"></a>`--json`                | Print the result as JSON instead of a report: the object the [API](#api) returns                                                                                                                      | Off                                       |
| <a id="cli-no-cache"></a>`--no-cache`        | Analyse every file again instead of reusing the results for unchanged ones. The cache is kept in `node_modules/.cache/selector-drift`, or in the system's temp folder when there is no `node_modules` | Cache on                                  |
| <a id="cli-max-time"></a>`--max-time <ms>`   | Give up after this many milliseconds and exit 0. Made for [pre-commit hooks](#pre-commit)                                                                                                             | No limit                                  |
| <a id="cli-help"></a>`-h, --help`            | Show the help                                                                                                                                                                                         |                                           |
| <a id="cli-version"></a>`-v, --version`      | Show the version                                                                                                                                                                                      |                                           |

A flag wins over the same setting in the config file. Everything else is set in the
[configuration](#configuration).

### Exit codes

| Code | Meaning                                                                                                                                         |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `0`  | Every selector was found, or [`--max-time`](#cli-max-time) ran out                                                                              |
| `1`  | At least one selector is missing from source, a test file could not be read, or a test attribute is unused with [`--unused error`](#cli-unused) |
| `2`  | Configuration or usage error                                                                                                                    |

Kinds set to `warn` under [`selectors`](#selectors), as text is by default, never change the exit
code.

[↑ Back to contents](#contents)

## Configuration

### The config file

Optional. Create `selector-drift.config.mjs` in the project root, or add a `"selector-drift"` key
to `package.json`. The file can also end in `.js`, `.cjs` or `.json`, and
[`--config`](#cli-config) names one anywhere else.

```js
import { defineConfig } from "selector-drift";

export default defineConfig({
  attributes: ["data-testid"],
  tests: ["e2e/**/*.ts"],
  source: ["src/**/*.{ts,tsx}"],
  exclude: ["src/legacy/**"],

  // Helpers that can't be detected, such as ones from an npm package
  helpers: ["byTestId", { name: "within", arg: 1 }],

  // Functions tests pass values through: el(format("Save Button")) is checked as "save-button"
  transforms: {
    format: (value) => value.trim().toLowerCase().replace(/\s+/g, "-"),
  },

  // How hard to check each kind besides test attributes: "error", "warn" or "off"
  selectors: { id: "error", class: "error", name: "error", text: "warn" },

  // Values rendered in ways the check can't see, such as by a third-party component
  extraPatterns: ["datepicker-*", ".fc-*", "#portal-root"],

  // Selectors and attributes to leave alone
  ignore: ["legacy-*", ".js-*", '[name="csrf"]', '"Loading*"'],

  strict: false,
  unused: "warn",
});
```

Every option is optional. `defineConfig` adds type checking and autocomplete. An option the check
doesn't know is a configuration error ([exit code 2](#exit-codes)), so a typo never goes unnoticed.

### Options

| Option                                    | Type                            | Default                                                        | What it does                                                                                                                                                                               |
| ----------------------------------------- | ------------------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| <a id="attributes"></a>`attributes`       | `string[]`                      | The [built-in five](#test-attributes), plus any detected       | The test attributes your tests select on. Setting it replaces the whole list, so name every attribute you use. `"data-test-*"` adds [attributes named after the element](#test-attributes) |
| <a id="tests"></a>`tests`                 | Globs                           | [Detected](#test-frameworks)                                   | Where your test files are. Setting it replaces detection, `testDir` and `specPattern` included                                                                                             |
| <a id="source"></a>`source`               | Globs                           | [Detected](#frontends)                                         | Where your frontend source is. Setting it replaces detection, [workspace packages](#monorepos) included. Stylesheets and translation files beside it are found on their own                |
| <a id="exclude"></a>`exclude`             | Globs                           | None                                                           | Files to leave out of both                                                                                                                                                                 |
| <a id="helpers"></a>`helpers`             | Names, or `{ name, arg }`       | None                                                           | Helper functions that [can't be detected](#your-own-helpers). `arg` is the position of the value, counted from 0, when it isn't first                                                      |
| <a id="transforms"></a>`transforms`       | Functions, by name              | None                                                           | Functions your tests pass a value through before selecting. The check applies the same function. Needs a `.mjs`, `.js` or `.cjs` config file                                               |
| <a id="selectors"></a>`selectors`         | `{ id, class, name, text }`     | `{ id: "error", class: "error", name: "error", text: "warn" }` | How hard to check each [kind](#selector-kinds): `"error"`, `"warn"` or `"off"`. Kinds left out keep their default                                                                          |
| <a id="extrapatterns"></a>`extraPatterns` | [Selectors](#selector-notation) | None                                                           | Values the app does render, in ways the check can't see. A selector that matches counts as found                                                                                           |
| <a id="ignore"></a>`ignore`               | [Selectors](#selector-notation) | None                                                           | Selectors not to check at all, and attributes to keep off the [unused list](#unused-attributes)                                                                                            |
| <a id="strict"></a>`strict`               | `boolean`                       | `false`                                                        | Turn off [loose matches](#how-a-match-is-decided). Same as [`--strict`](#cli-strict)                                                                                                       |
| <a id="unused"></a>`unused`               | `"warn"`, `"error"`, `"off"`    | `"warn"`                                                       | What to do about [test attributes no test selects](#unused-attributes). Same as [`--unused`](#cli-unused)                                                                                  |

Globs are relative to the project root and may point outside it (`../frontend/src/**`), for tests
or a frontend kept in another repository. A helper is matched by name whatever it is called on:
`"byTestId"` also covers `page.byTestId('save')`.

### Selector notation

[`extraPatterns`](#extrapatterns) and [`ignore`](#ignore) are written the way reports show a
selector: `save` for a test attribute, `#save` for an id, `.menu` for a class, `[name="email"]` for
a name, `"Sign in"` for text and `[data-test-save]` for an attribute named after its element. `*`
is a wildcard.

### Ignore comments

Leave a selector in a test alone with a comment above its statement, or at the end of its line:

```ts
// selector-drift-ignore: only rendered behind a feature flag
await expect(page.getByTestId("beta-banner")).toBeHidden();
```

A comment on a line of its own covers the statement below it, however many lines that runs to.
One at the end of a line covers that line only.

The same comment in source keeps an attribute off the [unused list](#unused-attributes). It goes
on the attribute's line, or on a line of its own above the attribute or its tag.

[↑ Back to contents](#contents)

## Tests in Java, Kotlin, Python, C# and Ruby

JavaScript and TypeScript tests are parsed. Test files in other languages are read as text, which
is enough for the calls that take a selector:

| Library      | Read                                                                                        |
| ------------ | ------------------------------------------------------------------------------------------- |
| Playwright   | `locator("#save")`, `get_by_test_id("save")`, `GetByLabel("Email")`, `page.click("#save")`  |
|              | `get_by_role("button", name="Sign in")`, `to_have_class("open")`, `has_text="Sign in"`      |
| Selenium     | `By.id("save")`, `By.cssSelector(".menu")`, `By.xpath(…)`, `By.name`, `By.linkText`         |
|              | In each binding's spelling: `By.Id("save")`, `(By.ID, "save")`, `find_element(id: 'save')`  |
| Selenide     | `$("#save")`, `$$(".row")`, `$x("//main")`, `byText("Sign in")`, `cssClass("open")`         |
| Capybara     | `find('#save')`, `within '.menu'`, `have_css('.open')`, `click_button 'Sign in'`, `fill_in` |
| Any language | A selector in one string: `"[data-test='save']"`, `"//*[@data-test='save']"`                |

A project without a `package.json` needs no configuration when its files are in
[the usual places](#everything-else). Otherwise point [`tests`](#tests) and [`source`](#source) at
them:

```js
export default defineConfig({
  tests: ["src/test/java/**/*.java"],
  source: ["../frontend/src/**/*.{html,ts}"],
});
```

What reading as text means:

- **Plain names are only read in a browser test.** `byId("x")`, `hasClass("x")` and
  `locator("x")` are ordinary names, and a unit test has a `Country.byName("France")` of its own.
  They are read in a file that names Selenium, Selenide, Playwright, Appium or Capybara, which its
  imports do, or that drives a `page`. Capybara needs no import, so its calls are also read in a
  spec under `system/` or `features/`, or one that calls `visit`.
- **A value filled in at runtime is checked by its static part.** `f"#row-{row_id}"`,
  `$"#row-{id}"`, `"#row-$id"` and `"#row-" + id` are all checked as `#row-*`.
- **Comments are not read**, so a selector in commented-out code is not checked. An
  [ignore comment](#ignore-comments) goes on the selector's line, or alone on the line above.
- **Helpers are not detected.** List yours under [`helpers`](#helpers), and `byTest("save")` is
  read.
- **Constants are not followed.** `By.id(SAVE_BUTTON)` is not read.
- **A test attribute selector assembled from pieces** is counted as skipped.
- **Languages not listed here** are still read for test attributes: point [`tests`](#tests) at the
  files.

### Server-side form helpers

A form helper writes the id and the name of its field itself, so no template holds them. They are
worked out from the helper:

| Template             | Written as                      | Renders                                     |
| -------------------- | ------------------------------- | ------------------------------------------- |
| Rails                | `f.text_field :email`           | `id="user_email"`, `name="user[email]"`     |
|                      | `text_field_tag :q`             | `id="q"`, `name="q"`                        |
|                      | `form_for @user`                | `id="new_user"` or `id="edit_user_5"`       |
| Django               | `{{ form.email }}`              | `id="id_email"`, `name="email"`             |
| Flask (WTForms)      | `{{ form.email() }}`            | `id="email"`, `name="email"`                |
| Symfony              | `{{ form_row(form.email) }}`    | `id="signup_email"`, `name="signup[email]"` |
| ASP.NET              | `asp-for="Input.Email"`         | `id="Input_Email"`, `name="Input.Email"`    |
|                      | `Html.TextBoxFor(m => m.Email)` | `id="Email"`, `name="Email"`                |
| Laravel (Collective) | `Form::text('email')`           | `id="email"`, `name="email"`                |

What a Rails or a Symfony form is a form of isn't known here, so that part is a wildcard:
`#user_email` and `#account_email` both pass on `f.text_field :email`.

### Forms written out whole

`{{ form.as_p }}`, `{% crispy form %}` and `{{ form(form) }}` name no field in the template. The
fields are read from where the form is declared:

| Declared as                      | Written as                             | Renders                                     |
| -------------------------------- | -------------------------------------- | ------------------------------------------- |
| Django form                      | `email = forms.EmailField()`           | `id="id_email"`, `name="email"`             |
| Django model form, view or admin | `fields = ["title", "body"]`           | `id="id_title"`, `name="title"`             |
| Django model                     | `title = models.CharField()`           | The same, for `fields = "__all__"`          |
| django-filter                    | `price = django_filters.RangeFilter()` | `id="id_price_0"`, `name="price_min"`       |
| Flask (WTForms)                  | `email = StringField()`                | `id="email"`, `name="email"`                |
| Symfony form type                | `->add('email', EmailType::class)`     | `id="signup_email"`, `name="signup[email]"` |

Also read from the same files:

- **What a widget puts on its element**: `attrs={"class": "wide", "id": "email"}`, and
  `'attr' => ['class' => 'wide']` in Symfony.
- **A crispy-forms helper**: `form_id`, `form_class`, `css_class`, `css_id` and
  `Submit("save", "Save")`.
- **A field added when the form is made**: `self.fields["captcha"] = ...`.
- **A prefix or a formset**: `form-0-email` and `billing-email` pass on `email`.
- **One element per choice**: `#id_plan_0` passes on a field given radio buttons or checkboxes.
- **The forms Django and django-allauth bring**: sign in, sign up, password change and password
  reset, when the project uses them. The admin's sign-in form is one of these.

A model's fields are all taken to be rendered, whichever of them a form leaves out. A form that
comes from any other package is not known: its ids are a loose match where they start the way
Django starts them (`#id_email`), and its names are reported. List those under
[`extraPatterns`](#extrapatterns).

[↑ Back to contents](#contents)

## API

```js
import { check } from "selector-drift";

const result = await check({ cwd: process.cwd() });

for (const finding of result.missing) {
  console.log(`${finding.file}:${finding.line}  ${finding.selector}`);
}
```

`check` takes every [config option](#options), plus `cwd`, `config`, `cache` and `maxTime`: the
same as [`--cwd`](#cli-cwd), [`--config`](#cli-config), [`--no-cache`](#cli-no-cache) and
[`--max-time`](#cli-max-time) on the command line.

The result is what [`--json`](#cli-json) prints. It holds `missing` and `unparsed` (what fails
the check), `warnings`, `skipped`, `unused`, `stats` and what was `detected`. Each finding has a
`file`, `line`, `column`, `code`, `selector`, `kind` and, when there is one, a `suggestion`. Each
test file that could not be read has a `file`, `line` and `message`.

[↑ Back to contents](#contents)

## Troubleshooting

| Symptom                                        | Fix                                                                                                    |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| No test files or source files found            | Set [`tests`](#tests) and [`source`](#source) to where yours are                                       |
| Components from another package are reported   | The app's `package.json` doesn't list that package. Add it there, or set [`source`](#source)           |
| Playwright tests are not found                 | Your `testDir` is computed or outside the project. Set [`tests`](#tests)                               |
| Every `getByTestId()` value is reported        | Your test id attribute was not picked up. List it under [`attributes`](#attributes)                    |
| Fewer selectors found than you expect          | A helper was not detected. List it under [`helpers`](#helpers)                                         |
| A selector is reported, but the app renders it | Add it to [`extraPatterns`](#extrapatterns), or use an [ignore comment](#ignore-comments)              |
| A class from a UI library is reported          | Install the library as a direct dependency, or add the class to [`extraPatterns`](#extrapatterns)      |
| Text from an API is reported                   | It is a warning. Silence it with [`ignore`](#ignore), or `text: "off"` under [`selectors`](#selectors) |
| Too much to fix at once                        | Set a kind to `"warn"` under [`selectors`](#selectors), then tighten it later                          |
| Many selectors are skipped, or none checked    | Their values only exist at runtime. [`--verbose`](#cli-verbose) shows where                            |
| A test file could not be read                  | It has a syntax error. If it is not a test, leave it out with [`exclude`](#exclude)                    |
| The pre-commit hook passes without checking    | The run went over [`--max-time`](#cli-max-time) and was skipped, which is printed. Raise the budget    |

[↑ Back to contents](#contents)

## Limitations

The check is static and tuned to never fail on a selector that exists, so it can miss some drift:

- **Loose matches only prove a string exists.** `save` passes if `"save"` appears anywhere in
  source, and a class passes while a stylesheet, yours or a dependency's, still names it.
  [`--strict`](#cli-strict) closes this.
- **Composed values are checked by their static part.** `revenue-card` passes because something
  renders `*-card`.
- **A value with no static text can't be checked**, such as `` `${a}-${b}` ``. In a test it is
  counted as skipped, and in source it matches nothing. [`--verbose`](#cli-verbose) lists both.
- **All test attributes share one pool.** `[data-cy="save"]` passes if `save` is rendered as
  `data-test`.
- **A helper is only detected when the attribute name is written in its selector string.**
  Otherwise list it under [`helpers`](#helpers).
- **Ids and classes are only read from calls known to take a selector**, since `#fff` and `.json`
  are not selectors everywhere. A wrapper of your own is followed; a selector that is stored and
  used some other way is not.
- **Selectors are checked part by part.** `.menu .item` passes if both classes exist, wherever.
- **Generated class names can't be matched**: CSS Modules, styled-components and the like. Select
  those elements another way, or set `class: "off"` under [`selectors`](#selectors).
- **Text is matched as written.** Text built from pieces, or formatted at runtime, is a warning.
- **Tests in other languages are read as text**, so helpers and constants there are
  [not followed](#tests-in-java-kotlin-python-c-and-ruby).
- **A form from another package, written out whole, names no field.** Fields are
  [read from your own form classes](#forms-written-out-whole), and from Django's and allauth's
  sign-in forms. Any other package's are not known.
- **The unused list is advisory** when selectors were skipped.

[↑ Back to contents](#contents)

## Contributing

```sh
npm install
npm test          # unit tests and the fixture projects in test/fixtures
npm run typecheck
npm run bench     # cold and warm runs on a generated 1,800-file project
```

The fixture projects in `test/fixtures` are set up the way each framework recommends, with drift
planted in them; the tests assert that exactly that drift is reported. `test/matrix.test.ts` runs
every test framework against every frontend, and `test/languages.test.ts` covers the languages
that are read as text. To try a build against a real project:

```sh
npm run build
node bin/selector-drift.js --cwd /path/to/project --verbose
```

See [`--cwd`](#cli-cwd) and [`--verbose`](#cli-verbose).

## License

[MIT](LICENSE)

[pw-testdir]: https://playwright.dev/docs/api/class-testconfig#test-config-test-dir
[pw-testid]: https://playwright.dev/docs/api/class-testoptions#test-options-test-id-attribute
[pw-settestid]: https://playwright.dev/docs/api/class-selectors#selectors-set-test-id-attribute
[pw-settestid-py]: https://playwright.dev/python/docs/api/class-selectors#selectors-set-test-id-attribute
[pw-pom]: https://playwright.dev/docs/pom
[pw-fixtures]: https://playwright.dev/docs/test-fixtures
[cy-specpattern]: https://docs.cypress.io/app/references/configuration#e2e
[cy-commands]: https://docs.cypress.io/api/cypress-api/custom-commands
[cy-testing-library]: https://testing-library.com/docs/cypress-testing-library/intro/
[tl-configure]: https://testing-library.com/docs/dom-testing-library/api-configuration/#testidattribute
[vitest-testid]: https://vitest.dev/config/browser/locators#browser-locators-testidattribute
