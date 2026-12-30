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
406 matched (367 exact, 31 pattern, 8 loose) · 1 missing · 5 skipped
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

**Get started**

- [Quick start](#quick-start): install and run, then what is picked up for
  [Playwright](#playwright), [Cypress](#cypress) and [any other stack](#any-other-stack)
- [Run it on every commit](#run-it-on-every-commit): [pre-commit](#pre-commit) and [CI](#ci)
- [Reading the report](#reading-the-report): what each line of the output means

**What it checks**

- [What is supported](#what-is-supported): [test frameworks](#test-frameworks),
  [frontends](#frontends) and [everything else](#everything-else)
- [What it finds](#what-it-finds): [in tests](#in-tests), through
  [your own helpers](#your-own-helpers), [in source](#in-source), and
  [how a match is decided](#how-a-match-is-decided)
- [Selector kinds](#selector-kinds): [test attributes](#test-attributes),
  [ids and classes](#ids-and-classes), [`name`](#name), [text](#text) and what is
  [not checked](#not-checked)
- [Unused attributes](#unused-attributes): test attributes that no test selects

**Reference**

- [Command line](#command-line): [every flag](#flags) and the [exit codes](#exit-codes)
- [Configuration](#configuration): [the config file](#the-config-file),
  [every option](#options), [selector notation](#selector-notation) and
  [ignore comments](#ignore-comments)
- [Tests in Java, Kotlin, Python, C# and Ruby](#tests-in-java-kotlin-python-c-and-ruby)
- [API](#api): run the check from Node.js

**When something is off**

- [Troubleshooting](#troubleshooting): symptom and fix
- [Limitations](#limitations): what a static check can miss
- [Contributing](#contributing) · [License](#license)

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

Detected when `@playwright/test` or `playwright` is in `package.json`. There is nothing to
configure:

| What                  | Where it comes from                                                                                                                                                        |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Test files            | [`testDir`][pw-testdir] in `playwright.config`. Without one: `tests/`, `e2e/` and `playwright/`                                                                            |
| The test id attribute | [`testIdAttribute`][pw-testid] in `playwright.config`, or a [`selectors.setTestIdAttribute()`][pw-settestid] call in a setup file. See [Test attributes](#test-attributes) |
| Source files          | The folders of your frontend framework. See [Frontends](#frontends)                                                                                                        |

What is read in a Playwright test:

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
[fixture][pw-fixtures]:

```ts
// e2e/pages/TodoPage.ts
export class TodoPage {
  readonly input: Locator;

  constructor(private readonly page: Page) {
    this.input = page.getByTestId("new-todo-input");
  }

  item(id: number) {
    return this.page.getByTestId(`todo-${id}`);
  }
}

// e2e/fixtures.ts
export const test = base.extend<{ todo: TodoPage }>({
  todo: async ({ page }, use) => use(new TodoPage(page)),
});

// e2e/todo.spec.ts
test("adds a todo", async ({ todo }) => {
  await todo.input.fill("milk"); // "new-todo-input" is checked where the locator is made
  await expect(todo.item(1)).toBeVisible(); // checked as "todo-1"
});
```

More on what is followed: [Your own helpers](#your-own-helpers).

A `testDir` that is computed, is `.` or points outside the project is not used. Set
[`tests`](#tests) instead.

### Cypress

Detected when `cypress` is in `package.json`. There is nothing to configure:

| What                  | Where it comes from                                                                          |
| --------------------- | -------------------------------------------------------------------------------------------- |
| Test files            | `cypress/` and `src/**/*.cy.*`, plus [`specPattern`][cy-specpattern] from `cypress.config`   |
| The test id attribute | `data-cy`, `data-test`, `data-testid` and the rest of the [built-in list](#test-attributes)  |
| Custom commands       | Every [`Cypress.Commands.add()`][cy-commands] in your test files, `cypress/support` included |
| Source files          | The folders of your frontend framework. See [Frontends](#frontends)                          |

What is read in a Cypress test:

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

Custom commands and helper functions are followed to the selector they build:

```ts
// cypress/support/commands.ts
Cypress.Commands.add("getBySel", (name) => cy.get(`[data-cy=${name}]`));

// cypress/e2e/login.cy.ts
cy.getBySel("login-submit").click(); // checked as "login-submit"
```

More on what is followed: [Your own helpers](#your-own-helpers).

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

A run with something to say looks like this:

```
✖ 2 selectors used in tests but not found in source

  e2e/filters.spec.ts:8:21
    locator(".todo-item.done")
    → ".done" is not rendered by any source file

  e2e/todo.spec.ts:10:14
    getByTestId("add-todo-btn")
    → "add-todo-btn" is not rendered by any source file
      did you mean "add-todo"? (src/App.tsx:15)

  Renamed or removed in source? Update the test. Rendered in a way the check
  cannot see? Add it to "extraPatterns", or put // selector-drift-ignore above the line.

⚠ 1 selector not found in source (text: set to warn)

  e2e/filters.spec.ts:9:21  text "Archive all"

  Text can come from data as well as from markup, so these don't fail the check.
  Under "selectors" in the config, "error" makes a kind fail and "off" stops looking.

24 selector uses in 5 test files (playwright), 6 source files (react)
21 matched (14 exact, 4 pattern, 3 loose) · 2 missing · 1 warning · 1 skipped (--verbose to list)
2 test attributes in source not selected by any test (--verbose to list)
Done in 31ms (9 cached, 2 analysed)
```

| In the report                                        | What it means                                                                                                                                                  | Read more                                              |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `✖ … used in tests but not found in source`          | Selectors that no source file renders, each with the test's file, line and column, the code as written and the value looked for. These fail the check          | [Selector kinds](#selector-kinds)                      |
| `did you mean …?`                                    | The closest value that source does render, and where                                                                                                           |                                                        |
| `⚠ … not found in source`                            | The same, for a kind set to `warn`: reported, never fails. The first 10 are listed                                                                             | [`selectors`](#selectors), [`--verbose`](#cli-verbose) |
| `selector uses`                                      | Places in your tests where a selector is used. One use can hold several selectors: `.todo-item.done` is two classes                                            | [In tests](#in-tests)                                  |
| `(playwright)`, `(react)`                            | What was detected, joined with `+` when there are several. `custom` when you set [`tests`](#tests) or [`source`](#source), `default` when nothing was detected | [What is supported](#what-is-supported)                |
| `exact`, `pattern`, `loose`                          | How each match was made                                                                                                                                        | [How a match is decided](#how-a-match-is-decided)      |
| `skipped`                                            | Selectors whose value only exists at runtime, so there was nothing to check                                                                                    | [`--verbose`](#cli-verbose) lists them                 |
| `ignored`                                            | Selectors left alone by an [`ignore`](#ignore) pattern. Only shown when there are some                                                                         | [`ignore`](#ignore)                                    |
| `test attributes in source not selected by any test` | Attributes that are rendered for tests but that no test asks for                                                                                               | [Unused attributes](#unused-attributes)                |
| `cached`, `analysed`                                 | Files whose results were reused, and files read on this run                                                                                                    | [`--no-cache`](#cli-no-cache)                          |

When everything matches, the first line is `✔ All 412 selectors found in source`. When no
selectors were found in your tests at all, the report says so: see
[Troubleshooting](#troubleshooting). What the command exits with is under
[Exit codes](#exit-codes).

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

Exactly what is read from a test is listed for [Playwright](#playwright) and
[Cypress](#cypress) above, and for every framework under [In tests](#in-tests).

### Frontends

| Framework           | Detected from                                                                      | Source files searched                               |
| ------------------- | ---------------------------------------------------------------------------------- | --------------------------------------------------- |
| React, Preact       | `react`, `preact`                                                                  | `src/`                                              |
| Next.js             | `next`                                                                             | `src/`, `app/`, `components/`, `pages/`             |
| React Router, Remix | `@react-router/dev`, `@remix-run/react`                                            | `app/`, `src/`                                      |
| React Native, Expo  | `react-native`, `expo`                                                             | `src/`, `app/`, `components/`, `screens/`, `App.*`  |
| Vue                 | `vue`                                                                              | `src/`                                              |
| Nuxt                | `nuxt`                                                                             | `src/`, `app/`, `components/`, `pages/`, `layouts/` |
| Angular             | `@angular/core`                                                                    | `src/`                                              |
| Svelte, SvelteKit   | `svelte`, `@sveltejs/kit`                                                          | `src/`                                              |
| Solid, Qwik, Lit    | `solid-js`; `@builder.io/qwik`, `@qwik.dev/core`; `lit`, `lit-element`, `lit-html` | `src/`                                              |
| Astro               | `astro`                                                                            | `src/`                                              |
| Ember               | `ember-source`                                                                     | `app/`, `addon/`                                    |

Files under these folders that are not app code are left out: tests (`*.spec.*`, `*.test.*`,
`*.cy.*`, `__tests__/`), stories, mocks and type declarations.

### Everything else

When `package.json` names none of these, or there is no `package.json` at all, the usual places
are searched instead. That covers a server-rendered app with a test suite in another language:

- **Tests**: `cypress/`, `e2e/`, `tests/`, `test/`; for other languages also `spec/`, `features/`
  and `src/test/`
- **Source**: `src/`, and the template folders `templates/` (Django, Flask), `app/views/` (Rails),
  `resources/views/` (Laravel), `Views/`, `Pages/` and `Components/` (ASP.NET, Blazor)

Templates are read whatever they are written in: HTML, ERB, HAML, Slim, Jinja, Twig, Blade, Razor,
JSP, Handlebars, EJS and Pug.

Files anywhere else are named with [`tests`](#tests) and [`source`](#source).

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

> There are many ways to write tests. If yours uses a pattern that isn't picked up,
> [open an issue](https://github.com/dingraham/selector-drift/issues) or
> [contribute it](#contributing).

### Your own helpers

Helpers need no setup. Any function that builds a selector from a parameter is recognised, whatever
it is called:

```ts
// Playwright: a page object method, a function, and a function built on a function
class TodoPage {
  item(id: number) {
    return this.page.getByTestId(`todo-${id}`);
  }
}
export const byId = (page: Page, id: string) => page.getByTestId(id);
export const card = (page: Page, name: string) => byId(page, `${name}-card`);

// Cypress: a function and a custom command
export const el = (name: string) => cy.get(`[data-test="${name}"]`);
Cypress.Commands.add("getBySel", (name) => cy.get(`[data-test=${name}]`));
```

What happens to the value on its way to the helper:

| The value is          | Example                                              | Checked as                          |
| --------------------- | ---------------------------------------------------- | ----------------------------------- |
| Written out           | `todoPage.item(3)`, `card(page, 'revenue')`          | `todo-3`, `revenue-card`            |
| Kept somewhere else   | A constant, an enum, an object, an import, a ternary | Each value it can be                |
| One of a list         | A loop over an array, the table of an `it.each`      | Every value in the list             |
| Partly dynamic        | ``page.getByTestId(`row-${id}`)``                    | The pattern `row-*`                 |
| A regular expression  | `page.getByTestId(/todo-\d+/)`                       | The pattern `*todo-*`               |
| Only known at runtime | `page.getByTestId(await nextId())`                   | Counted as skipped, never a failure |

[`--verbose`](#cli-verbose) lists every skipped selector.

Two cases need a line of [configuration](#configuration):

- **A helper that can't be detected**, such as one imported from a package: list it under
  [`helpers`](#helpers).
- **A helper that changes the value before selecting**, such as lower-casing it: describe the
  change under [`transforms`](#transforms).

### In source

Attributes are read wherever a framework lets you write them:

| Written as         | Examples                                                                             |
| ------------------ | ------------------------------------------------------------------------------------ |
| Plain attributes   | `<button id="save" class="btn primary" name="save" data-test="save">`                |
| JSX                | `data-testid={id}`, `className={clsx('menu', { open })}`, `htmlFor="email"`          |
| Bound attributes   | `:data-test`, `:class="{ open }"`, `[attr.data-test]`, `[class.open]`, `class:open`  |
| Objects            | `createElement('div', { id: 'main' })`, `<input {...field} />`, `v-bind="attrs"`     |
| The DOM            | `el.id = 'main'`, `classList.add('open')`, `setAttribute('data-test', 'save')`       |
| Form libraries     | `register('email')`, `formControlName="email"`                                       |
| Template shorthand | `form#login.card` in Pug, HAML and Slim                                              |
| Interpolation      | `id="row-{{ id }}"`, `id="row-{id}"`, ``:id="`row-${id}`"``: each checked as `row-*` |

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
through props or shared constants. [`--strict`](#cli-strict) turns the loose tier off.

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

A setup file is one that your Jest, Vitest or Playwright config names under `setupFiles`,
`setupFilesAfterEnv` or `globalSetup`, or any file with `setup` or `conftest` in its name in the
project root, `src/`, `src/test/`, `test/`, `tests/`, `e2e/`, `config/` or `playwright/`.
Everything in `cypress/support/` counts too.

Any other attribute goes under [`attributes`](#attributes).

Two more forms are read as test attributes:

- **React Native's `testID`**, which is what Detox's `by.id()` selects.
- **Attributes named after the element**, the style of
  [ember-test-selectors](https://github.com/mainmatter/ember-test-selectors):
  `<button data-test-save>` selected by `[data-test-save]`, or with a value,
  `data-test-field="email"`. Any `data-test-*` attribute is read this way, in any framework, and
  reported as it is written: `[data-test-save]`.

### Ids and classes

Read wherever each framework writes them: static and bound attributes, class objects and arrays,
`[class.open]`, `class:open`, `classList`, `clsx`/`cva`-style calls, class lists kept in a
variable of the same file, and attributes passed as an object.

A class or id that only a stylesheet names is a loose match. So is one that a direct dependency
styles or renders, such as `.ant-btn` or `.MuiButton-root`; no need to list those.

Level: `id` and `class` under [`selectors`](#selectors), each `error` by default.

### `name`

Angular's `formControlName` is checked like `name`, as `[formcontrolname="email"]`. Fields
registered with a form library, such as React Hook Form's `register('email')`, count as rendering
that name.

Level: `name` under [`selectors`](#selectors), `error` by default.

### Text

Text is searched for across your source and translation files (`locales/`, `i18n/`, `messages/`,
`config/locales/` and the like). It warns by default because text also comes from an API, and a
warning there is not drift.

Text a test types in, mocks or renders itself is left out, and so is text in an assertion such as
`toHaveText()`.

Level: `text` under [`selectors`](#selectors), `warn` by default.

### Not checked

Tags, states and positions say nothing about your source and are skipped: `button`,
`:first-child`, `[type="submit"]`, `[aria-expanded="true"]`.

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

| Code | Meaning                                                                                                          |
| ---- | ---------------------------------------------------------------------------------------------------------------- |
| `0`  | Every selector was found, or [`--max-time`](#cli-max-time) ran out                                               |
| `1`  | At least one selector is missing from source, or a test attribute is unused with [`--unused error`](#cli-unused) |
| `2`  | Configuration or usage error                                                                                     |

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

  // Helpers that can't be detected, such as ones imported from a package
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

Every option is optional: set only what you need to change. `defineConfig` adds type checking and
autocomplete and nothing else. An option the check doesn't know is a configuration error
([exit code 2](#exit-codes)), so a typo never goes unnoticed.

### Options

| Option                            | What it is for                                     | Default                                                        |
| --------------------------------- | -------------------------------------------------- | -------------------------------------------------------------- |
| [`attributes`](#attributes)       | The test attributes your tests select on           | The [built-in five](#test-attributes), plus any detected       |
| [`tests`](#tests)                 | Where your test files are                          | [Detected](#test-frameworks)                                   |
| [`source`](#source)               | Where your frontend source is                      | [Detected](#frontends)                                         |
| [`exclude`](#exclude)             | Files to leave out of both                         | None                                                           |
| [`helpers`](#helpers)             | Helper functions that can't be detected            | None                                                           |
| [`transforms`](#transforms)       | Functions your tests pass values through           | None                                                           |
| [`selectors`](#selectors)         | How hard to check ids, classes, `name` and text    | `{ id: "error", class: "error", name: "error", text: "warn" }` |
| [`extraPatterns`](#extrapatterns) | Values the app renders in ways the check can't see | None                                                           |
| [`ignore`](#ignore)               | Selectors and attributes to leave alone            | None                                                           |
| [`strict`](#strict)               | Whether to turn off loose matches                  | `false`                                                        |
| [`unused`](#unused)               | What to do about test attributes no test selects   | `"warn"`                                                       |

#### `attributes`

The attributes your tests select on.

- **Type**: `string[]`
- **Default**: `data-test`, `data-testid`, `data-test-id`, `data-cy` and `data-qa`, plus any
  [custom test id attribute](#test-attributes) found in your Playwright, Vitest or Testing Library
  setup

```js
attributes: ["data-testid", "data-pw"],
```

Setting this replaces the whole default list, detected attributes included, so name every
attribute you use.

#### `tests`

Globs for your test files, relative to the project root.

- **Type**: `string[]`
- **Default**: detected from `package.json`. See [Test frameworks](#test-frameworks)

```js
tests: ["e2e/**/*.ts", "playwright/**/*.ts"],
```

Setting this replaces what was detected, Playwright's `testDir` and Cypress's `specPattern`
included, and the [report](#reading-the-report) then says `custom`. A glob may point outside the
project root (`../e2e/**`), for tests kept in a separate repository.

#### `source`

Globs for your frontend source files, relative to the project root.

- **Type**: `string[]`
- **Default**: detected from `package.json`. See [Frontends](#frontends)

```js
source: ["src/**/*.{ts,tsx}", "../design-system/src/**/*.tsx"],
```

A glob may point outside the project root, for a frontend kept in a separate repository.
Stylesheets and translation files beside your source are found on their own: there is no need to
list them.

#### `exclude`

Globs for files to leave out of both [`tests`](#tests) and [`source`](#source).

- **Type**: `string[]`
- **Default**: none

```js
exclude: ["src/legacy/**", "e2e/visual/**"],
```

#### `helpers`

Functions whose argument is a test attribute value, for the ones that
[can't be detected](#your-own-helpers).

- **Type**: `(string | { name: string; arg?: number })[]`
- **Default**: none. `getByTestId()` and the Testing Library queries are built in

```js
helpers: ["byTestId", { name: "within", arg: 1 }],
```

A string names a function whose first argument is the value: `byTestId('save')`. Use
`{ name, arg }` when the value comes later; `arg` counts from 0, so `arg: 1` reads
`within(page, 'save')`. A helper is matched by its name whatever it is called on, so `"byTestId"`
also covers `page.byTestId('save')`.

Most projects never need this: a helper defined in your own test files is found without it. It is
needed for a helper imported from a package, and for tests in
[other languages](#tests-in-java-kotlin-python-c-and-ruby).

#### `transforms`

Functions your tests pass a value through before selecting, by name. The check applies the same
function.

- **Type**: `Record<string, (value: string) => string>`
- **Default**: none

```js
transforms: {
  format: (value) => value.trim().toLowerCase().replace(/\s+/g, "-"),
},
```

With that, `el(format("Save Button"))` is checked as `save-button`. Functions can't be written in
JSON, so this option needs a `.mjs`, `.js` or `.cjs` config file.

#### `selectors`

How hard to check each [kind of selector](#selector-kinds) besides test attributes.

- **Type**: `{ id?, class?, name?, text? }`, each `"error"`, `"warn"` or `"off"`
- **Default**: `{ id: "error", class: "error", name: "error", text: "warn" }`

```js
selectors: { class: "warn", text: "off" },
```

`"error"` fails the check on a miss, `"warn"` reports it and `"off"` stops looking. Kinds you leave
out keep their default.

#### `extraPatterns`

Values the app does render, in ways the check can't see: by a third-party component, on the
server, from a CMS.

- **Type**: `string[]`, in [selector notation](#selector-notation)
- **Default**: none

```js
extraPatterns: ["datepicker-*", ".fc-*", "#portal-root"],
```

A selector that matches one of these counts as found.

#### `ignore`

Selectors to leave alone altogether.

- **Type**: `string[]`, in [selector notation](#selector-notation)
- **Default**: none

```js
ignore: ["legacy-*", ".js-*", '[name="csrf"]', '"Loading*"'],
```

A test selector that matches is not checked, and is counted as `ignored` in the
[report](#reading-the-report). A test attribute in source that matches is kept off the
[unused list](#unused-attributes). To skip one line instead, use an
[ignore comment](#ignore-comments).

`extraPatterns` or `ignore`? Use [`extraPatterns`](#extrapatterns) for something the app really
renders, and `ignore` for something you don't want checked.

#### `strict`

Only accept values written on an element, and not strings that appear elsewhere in source. This
turns off the loose tier of [how a match is decided](#how-a-match-is-decided).

- **Type**: `boolean`
- **Default**: `false`
- **On the command line**: [`--strict`](#cli-strict)

```js
strict: true,
```

#### `unused`

What to do about [test attributes that no test selects](#unused-attributes).

- **Type**: `"warn"`, `"error"` or `"off"`
- **Default**: `"warn"`
- **On the command line**: [`--unused`](#cli-unused)

```js
unused: "error",
```

### Selector notation

[`extraPatterns`](#extrapatterns) and [`ignore`](#ignore) are written the way reports show a
selector:

| To name                              | Write              |
| ------------------------------------ | ------------------ |
| A test attribute value               | `save`             |
| An id                                | `#save`            |
| A class                              | `.menu`            |
| A `name` attribute                   | `[name="email"]`   |
| Text                                 | `"Sign in"`        |
| An attribute named after its element | `[data-test-save]` |

`*` is a wildcard in any of them: `legacy-*`, `.fc-*`, `"Loading*"`.

### Ignore comments

Skip a single line of a test with a comment on it or on the line above:

```ts
// selector-drift-ignore: only rendered behind a feature flag
await expect(page.getByTestId("beta-banner")).toBeHidden();
```

The same comment in source keeps an attribute off the [unused list](#unused-attributes):

```html
<!-- selector-drift-ignore: read by the analytics script -->
<button data-testid="checkout-cta">Buy</button>
```

What follows the colon is for the next reader: say why.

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

- **A value filled in at runtime is checked by its static part.** `f"#row-{row_id}"`,
  `$"#row-{id}"` and `"#row-" + id` are all checked as `#row-*`.
- **Helpers are not detected.** List yours under [`helpers`](#helpers), and `byTest("save")` is
  read.
- **Constants are not followed.** `By.id(SAVE_BUTTON)` is not read.
- **A test attribute selector assembled from pieces** is counted as skipped.
- **Languages not listed here** are still read for test attributes: point [`tests`](#tests) at the
  files.

[↑ Back to contents](#contents)

## API

```js
import { check } from "selector-drift";

const result = await check({ cwd: process.cwd() });

for (const finding of result.missing) {
  console.log(`${finding.file}:${finding.line}  ${finding.selector}`);
}
```

`check` takes every [config option](#options), plus four of its own:

| Option    | What it does                                           | On the command line           |
| --------- | ------------------------------------------------------ | ----------------------------- |
| `cwd`     | Project root. Default: `process.cwd()`                 | [`--cwd`](#cli-cwd)           |
| `config`  | Path to a config file, relative to `cwd`               | [`--config`](#cli-config)     |
| `cache`   | Reuse per-file results between runs. Default: `true`   | [`--no-cache`](#cli-no-cache) |
| `maxTime` | Throw a `TimeBudgetError` after this many milliseconds | [`--max-time`](#cli-max-time) |

The result is what [`--json`](#cli-json) prints:

| Field             | Holds                                                                                                                              |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `ok`              | `true` when the check passed                                                                                                       |
| `missing`         | Findings that fail the check. Each has `file`, `line`, `column`, `code`, `selector`, `kind` and, when there is one, a `suggestion` |
| `warnings`        | The same, for [kinds set to `warn`](#selector-kinds)                                                                               |
| `skipped`         | Uses whose value only exists at runtime, each with `file`, `line`, `column` and `code`                                             |
| `unused`          | [Test attributes no test selects](#unused-attributes), each with `value`, `file` and `line`                                        |
| `unusedMode`      | The [`unused`](#unused) setting the run used                                                                                       |
| `selectors`       | The [`selectors`](#selectors) levels the run used                                                                                  |
| `vacuousPatterns` | Patterns in source too dynamic to match on, such as `*-*`                                                                          |
| `stats`           | The counts in the last lines of the [report](#reading-the-report)                                                                  |
| `detected`        | The test frameworks and frontends that were [detected](#what-is-supported)                                                         |
| `configFile`      | The [config file](#the-config-file) that was read, if any                                                                          |

`formatReport(result, { verbose, color })` turns a result into the text the command prints. A bad
configuration throws a `ConfigError`. Types for all of these are exported.

[↑ Back to contents](#contents)

## Troubleshooting

| Symptom                                        | Fix                                                                                                    |
| ---------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| No test files or source files found            | Set [`tests`](#tests) and [`source`](#source) to where yours are                                       |
| Playwright tests are not found                 | Your `testDir` is computed or outside the project. Set [`tests`](#tests)                               |
| Every `getByTestId()` value is reported        | Your test id attribute was not picked up. List it under [`attributes`](#attributes)                    |
| Fewer selectors found than you expect          | A helper was not detected. List it under [`helpers`](#helpers)                                         |
| A selector is reported, but the app renders it | Add it to [`extraPatterns`](#extrapatterns), or use an [ignore comment](#ignore-comments)              |
| A class from a UI library is reported          | Install the library as a direct dependency, or add the class to [`extraPatterns`](#extrapatterns)      |
| Text from an API is reported                   | It is a warning. Silence it with [`ignore`](#ignore), or `text: "off"` under [`selectors`](#selectors) |
| Too much to fix at once                        | Set a kind to `"warn"` under [`selectors`](#selectors), then tighten it later                          |
| Many selectors are skipped                     | Their values only exist at runtime. [`--verbose`](#cli-verbose) shows where                            |
| The pre-commit hook passes without checking    | The run went over [`--max-time`](#cli-max-time) and was skipped, which is printed. Raise the budget    |

[↑ Back to contents](#contents)

## Limitations

The check is static and tuned to never fail on a selector that exists, so it can miss some drift:

- **Loose matches only prove a string exists.** `save` passes if `"save"` appears anywhere in
  source. [`--strict`](#cli-strict) closes this.
- **Composed values are checked by their static part.** `revenue-card` passes because something
  renders `*-card`.
- **Patterns with no static text are dropped**, such as `` `${a}-${b}` ``.
  [`--verbose`](#cli-verbose) lists them.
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

[`--cwd`](#cli-cwd) and [`--verbose`](#cli-verbose) are described under
[Command line](#command-line).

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
