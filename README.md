# selector-drift

[![npm](https://img.shields.io/npm/v/selector-drift)](https://www.npmjs.com/package/selector-drift)
[![CI](https://github.com/dingraham/selector-drift/actions/workflows/ci.yml/badge.svg)](https://github.com/dingraham/selector-drift/actions/workflows/ci.yml)
[![license](https://img.shields.io/github/license/dingraham/selector-drift)](LICENSE)

Find test selectors that no longer match your frontend, without running a test.

```
✖ 1 selector used in tests but not found in source

  cypress/e2e/login.cy.ts:8:5
    el('login-submit-btn')
    → "login-submit-btn" is not rendered by any source file
      did you mean "login-submit-button"? (src/components/LoginForm.vue:9)

412 selector uses in 38 test files (cypress), 1,204 source files (vue)
406 matched (367 exact, 31 pattern, 8 loose) · 1 missing · 5 skipped
Done in 84ms (1,240 cached, 2 analysed)
```

Rename a `data-test` attribute, an id or a class and nothing fails until the end-to-end suite runs.
`selector-drift` reads your tests and your source and fails the commit that broke them.

- **Zero config**: your test framework and frontend are detected from `package.json`
- **Every kind of selector**: test attributes, ids, classes, `name` attributes and visible text
- **Every common stack**: Cypress, Playwright, Selenium and [the rest](#test-frameworks), against
  Vue, React, Angular and [the rest](#frontends), with tests in JavaScript, TypeScript,
  [Java, Python, C# or Ruby](#tests-in-java-kotlin-python-c-and-ruby)
- **Fast**: about 100 ms on 1,800 files, so it fits in a pre-commit hook
- **Follows your helpers**: `el('save')`, page objects and custom commands, with no setup
- **Actionable**: file, line and a "did you mean" for every finding
- **Both directions**: also lists test attributes that no test selects

**Contents:** [Install](#install) · [Usage](#usage) · [What is supported](#what-is-supported) ·
[What it finds](#what-it-finds) · [Selector kinds](#selector-kinds) ·
[Unused attributes](#unused-attributes) · [Options](#options) ·
[Configuration](#configuration) · [Other languages](#tests-in-java-kotlin-python-c-and-ruby) ·
[API](#api) · [Troubleshooting](#troubleshooting) · [Limitations](#limitations)

## Install

```sh
npm install --save-dev selector-drift
```

Requires Node.js 22 or later.

## Usage

```sh
npx selector-drift
```

That is the whole setup for a project laid out the usual way. Your test framework and frontend are
detected from `package.json`, and the folders each one normally uses are searched: see
[what is supported](#what-is-supported). Files somewhere else? Set `tests` and `source` in the
[configuration](#configuration).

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
    "{src,cypress,e2e,tests}/**/*": "selector-drift --max-time 2000"
  }
}
```

`--max-time` exits 0 if the check runs over its budget, so the hook never holds up a commit. The
whole project is checked every time; unchanged files come from a cache.

### CI

```yaml
- run: npx selector-drift
```

## What is supported

A project with several of these, such as Cypress and Playwright side by side, gets all of them.

### Test frameworks

| Framework           | Test files                                                             |
| ------------------- | ---------------------------------------------------------------------- |
| Cypress             | `cypress/`, `src/**/*.cy.*`, and `specPattern` from `cypress.config`   |
| Playwright          | `testDir` from `playwright.config`, or `tests/`, `e2e/`, `playwright/` |
| WebdriverIO         | `test/`, `tests/`, `e2e/`, `features/`                                 |
| Selenium            | `test/`, `tests/`, `e2e/`                                              |
| Puppeteer           | `test/`, `tests/`, `e2e/`, `__tests__/`                                |
| TestCafe            | `test/`, `tests/`, `e2e/`, `testcafe/`                                 |
| Nightwatch          | `test/`, `tests/`, `e2e/`, `nightwatch/`                               |
| Detox               | `e2e/`                                                                 |
| Testing Library     | `src/**/*.{test,spec}.*`, `__tests__/`, `test/`, `tests/`              |
| Vue Test Utils      | same as Testing Library                                                |
| Vitest browser mode | same as Testing Library                                                |
| Angular `TestBed`   | `src/**/*.spec.ts`                                                     |
| Ember (QUnit)       | `tests/`, including `.gjs` and `.gts` files                            |

Tests written in [Java, Kotlin, Python, C# and Ruby](#tests-in-java-kotlin-python-c-and-ruby) are
read too: Selenium, Selenide, Playwright and Capybara.

### Frontends

| Framework           | Source files                                        |
| ------------------- | --------------------------------------------------- |
| Vue                 | `src/`                                              |
| Nuxt                | `src/`, `app/`, `components/`, `pages/`, `layouts/` |
| React, Preact       | `src/`                                              |
| Next.js             | `src/`, `app/`, `components/`, `pages/`             |
| React Router, Remix | `app/`, `src/`                                      |
| React Native, Expo  | `src/`, `app/`, `components/`, `screens/`, `App.*`  |
| Angular             | `src/`                                              |
| Svelte, SvelteKit   | `src/`                                              |
| Solid, Qwik, Lit    | `src/`                                              |
| Astro               | `src/`                                              |
| Ember               | `app/`, `addon/`                                    |

### Everything else

When `package.json` names none of these, or there is no `package.json` at all, the usual places
are searched instead. That covers a server-rendered app with a test suite in another language:

- **Tests**: `cypress/`, `e2e/`, `tests/`, `test/`; for other languages also `spec/`, `features/`
  and `src/test/`
- **Source**: `src/`, and the template folders `templates/` (Django, Flask), `app/views/` (Rails),
  `resources/views/` (Laravel), `Views/`, `Pages/` and `Components/` (ASP.NET, Blazor)

Templates are read whatever they are written in: HTML, ERB, HAML, Slim, Jinja, Twig, Blade, Razor,
JSP, Handlebars, EJS and Pug.

## What it finds

### In tests

| Selector               | Examples                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------- |
| Test attributes        | `cy.get('[data-test="save"]')`, `$('[data-test^="row-"]')`, `getByTestId('save')`     |
| XPath                  | `By.xpath('//*[@data-test="save"]')`, `cy.xpath('//*[@id="save"]')`                   |
| Ids and classes        | `cy.get('#save')`, `page.locator('.menu.open')`, `By.id('save')`                      |
| `name` attributes      | `$('input[name="email"]')`, `By.name('email')`                                        |
| Text and labels        | `cy.contains('Sign in')`, `getByRole('button', { name: 'Sign in' })`, `$('=Sign in')` |
| Assertions             | `toHaveClass('open')`, `.should('have.attr', 'name', 'email')`                        |
| Selectors kept as data | `{ selector: '#menu' }`, Nightwatch page-object `elements`, `{ css: '#save' }`        |
| Your own helpers       | `el('save')`, `cy.getBySel('save')`, `todoPage.item(3)`                               |

Each framework is read in its own idiom: `wrapper.find('.menu')` and
`expect(wrapper.classes()).toContain('open')` in Vue Test Utils, `By.css('.menu')` and
`nativeElement.querySelector('#save')` in Angular specs, `click('[data-test-save]')` and
`assert.dom('.menu').hasClass('open')` in Ember, `element(by.id('save'))` in Detox.

Helpers need no setup. Any function that builds a selector from a parameter is recognised, whatever
it is called:

```ts
export const el = (name: string) => cy.get(`[data-test="${name}"]`);
export const card = (name: string) => el(`${name}-card`); // helpers built on helpers

Cypress.Commands.add("getBySel", (name) => cy.get(`[data-test=${name}]`));

class TodoPage {
  item(id: number) {
    return this.page.getByTestId(`todo-${id}`);
  }
}
```

Values are followed through constants, enums, objects, imports, ternaries, loops and the tables of
`it.each`. A partly dynamic value such as ``el(`row-${id}`)`` is checked as `row-*`. A value only
known at runtime is counted as skipped; `--verbose` lists those.

> There are many ways to write tests. If yours uses a pattern that isn't picked up,
> [open an issue](https://github.com/dingraham/selector-drift/issues) or
> [contribute it](#contributing).

### In source

Attributes are read wherever a framework lets you write them:

| Written as         | Examples                                                                             |
| ------------------ | ------------------------------------------------------------------------------------ |
| Plain attributes   | `<button id="save" class="btn primary" name="save" data-test="save">`                |
| Bound attributes   | `:data-test`, `:class="{ open }"`, `[attr.data-test]`, `[class.open]`, `class:open`  |
| JSX                | `data-testid={id}`, `className={clsx('menu', { open })}`, `htmlFor="email"`          |
| Objects            | `createElement('div', { id: 'main' })`, `<input {...field} />`, `v-bind="attrs"`     |
| The DOM            | `el.id = 'main'`, `classList.add('open')`, `setAttribute('data-test', 'save')`       |
| Form libraries     | `register('email')`, `formControlName="email"`                                       |
| Template shorthand | `form#login.card` in Pug, HAML and Slim                                              |
| Interpolation      | `id="row-{{ id }}"`, `id="row-{id}"`, ``:id="`row-${id}`"``: each checked as `row-*` |

Each selector is then matched in three tiers:

| Tier    | Meaning                       | Example in source                                    |
| ------- | ----------------------------- | ---------------------------------------------------- |
| exact   | Written on an element         | `<button data-test="save">`                          |
| pattern | Composed on an element        | ``:data-test="`${id}-card`"`` matches `revenue-card` |
| loose   | Appears as a string elsewhere | `const SAVE = "save"` in a constants file            |

The pattern tier is how shared components work: a `Card` that appends `-card` to the id it is given
matches every `*-card` selector. The loose tier avoids failing on values that reach the element
through props or shared constants; `--strict` turns it off.

## Selector kinds

Test attributes are the selectors least likely to drift, but few suites use nothing else. Every
kind is checked, each at its own level:

| Kind           | In reports       | Default | Found in source as                                     |
| -------------- | ---------------- | ------- | ------------------------------------------------------ |
| Test attribute | `save`           | `error` | `data-test="save"`, `testID="save"`                    |
| Id             | `#save`          | `error` | `id="save"`, `:id`, `[id]`, `<label for="save">`       |
| Class          | `.menu`          | `error` | `class="menu"`, `className`, `:class`, `clsx('menu')`  |
| `name`         | `[name="email"]` | `error` | `name="email"`, `:name`, `[name]`, `register('email')` |
| Text           | `"Sign in"`      | `warn`  | The text itself, in a component or a translation file  |

`error` fails the check, `warn` reports without failing and `off` stops looking:

```js
export default defineConfig({
  selectors: { class: "warn", text: "off" },
});
```

### Test attributes

`data-test`, `data-testid`, `data-test-id`, `data-cy` and `data-qa` are checked out of the box.

A custom attribute for `getByTestId()` is picked up from wherever you set it:

| Set in                               | As                                                      |
| ------------------------------------ | ------------------------------------------------------- |
| `playwright.config`                  | `use: { testIdAttribute: 'data-pw' }`                   |
| `vitest.config` (browser mode)       | `browser: { locators: { testIdAttribute: 'data-pw' } }` |
| A Jest, Vitest or Cypress setup file | `configure({ testIdAttribute: 'data-pw' })`             |
| A Playwright setup file              | `selectors.setTestIdAttribute('data-pw')`               |
| `conftest.py`                        | `playwright.selectors.set_test_id_attribute("data-pw")` |

Any other attribute goes under `attributes` in the [configuration](#configuration).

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
`:first-child`, `[type="submit"]`, `[aria-expanded="true"]`.

## Unused attributes

Test attributes in source that no test selects are counted in the summary and listed with
`--verbose`:

```
3 test attributes in source not selected by any test

  src/components/Filters.tsx:2   filter-all
  src/components/TodoItem.tsx:4  todo-toggle
  src/components/Card.tsx:8      *-card-title
```

| `--unused`       | Behaviour                     |
| ---------------- | ----------------------------- |
| `warn` (default) | Reported, never fails         |
| `error`          | Reported, and the check fails |
| `off`            | Not checked                   |

To keep an attribute that no test selects, mark it:

```html
<!-- selector-drift-ignore: read by the analytics script -->
<button data-test="checkout-cta">Buy</button>
```

## Options

| Flag                  | Description                                                     |
| --------------------- | --------------------------------------------------------------- |
| `-c, --config <file>` | Config file. Default: `selector-drift.config.{mjs,js,cjs,json}` |
| `--cwd <dir>`         | Project root. Default: current directory                        |
| `--strict`            | Only accept values written on an element, not strings elsewhere |
| `--unused <mode>`     | `warn` (default), `error` or `off`                              |
| `--verbose`           | List skipped selectors, every warning and unused attributes     |
| `--json`              | Print the result as JSON                                        |
| `--no-cache`          | Analyse every file again                                        |
| `--max-time <ms>`     | Give up after this long and exit 0                              |

Exit codes: `0` passed, `1` drift found, `2` configuration error.

## Configuration

Optional. Create `selector-drift.config.mjs`, or add a `"selector-drift"` key to `package.json`.

```js
import { defineConfig } from "selector-drift";

export default defineConfig({
  attributes: ["data-test"],
  tests: ["cypress/**/*.{ts,js}"],
  source: ["src/**/*.{vue,ts}"],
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

`extraPatterns` and `ignore` are written the way reports show a selector: `save` for a test
attribute, `#save` for an id, `.menu` for a class, `[name="email"]` for a name, `"Sign in"` for
text and `[data-test-save]` for an attribute named after its element. `*` is a wildcard.

Globs may point outside the project root (`../frontend/src/**`), for tests kept in a separate
repository.

Skip a single line with a comment on it or on the line above:

```ts
// selector-drift-ignore: only rendered behind a feature flag
el("beta-banner").should("not.exist");
```

## Tests in Java, Kotlin, Python, C# and Ruby

JavaScript and TypeScript tests are parsed. Test files in other languages are read as text, which
is enough for the calls that take a selector:

| Library      | Read                                                                                        |
| ------------ | ------------------------------------------------------------------------------------------- |
| Selenium     | `By.id("save")`, `By.cssSelector(".menu")`, `By.xpath(…)`, `By.name`, `By.linkText`         |
|              | In each binding's spelling: `By.Id("save")`, `(By.ID, "save")`, `find_element(id: 'save')`  |
| Selenide     | `$("#save")`, `$$(".row")`, `$x("//main")`, `byText("Sign in")`, `cssClass("open")`         |
| Playwright   | `locator("#save")`, `get_by_test_id("save")`, `GetByLabel("Email")`, `page.click("#save")`  |
|              | `get_by_role("button", name="Sign in")`, `to_have_class("open")`, `has_text="Sign in"`      |
| Capybara     | `find('#save')`, `within '.menu'`, `have_css('.open')`, `click_button 'Sign in'`, `fill_in` |
| Any language | A selector in one string: `"[data-test='save']"`, `"//*[@data-test='save']"`                |

A project without a `package.json` needs no configuration when its files are in
[the usual places](#everything-else). Otherwise point `tests` and `source` at them:

```js
export default defineConfig({
  tests: ["src/test/java/**/*.java"],
  source: ["../frontend/src/**/*.{html,ts}"],
});
```

What reading as text means:

- **A value filled in at runtime is checked by its static part.** `f"#row-{row_id}"`,
  `$"#row-{id}"` and `"#row-" + id` are all checked as `#row-*`.
- **Helpers are not detected.** List yours under `helpers`, and `byTest("save")` is read.
- **Constants are not followed.** `By.id(SAVE_BUTTON)` is not read.
- **A test attribute selector assembled from pieces** is counted as skipped.
- **Languages not listed here** are still read for test attributes: point `tests` at the files.

## API

```js
import { check } from "selector-drift";

const result = await check({ cwd: process.cwd() });

for (const finding of result.missing) {
  console.log(`${finding.file}:${finding.line}  ${finding.selector}`);
}
```

`check` takes every config option, plus `cwd`, `config`, `cache` and `maxTime`. The result holds
`missing` (what fails the check), `warnings`, `skipped`, `unused`, `stats` and what was `detected`.

## Troubleshooting

| Symptom                                        | Fix                                                             |
| ---------------------------------------------- | --------------------------------------------------------------- |
| No test files or source files found            | Set `tests` and `source` to where yours are                     |
| Fewer selectors found than you expect          | A helper was not detected. List it under `helpers`              |
| Every `getByTestId()` value is reported        | List your test id attribute under `attributes`                  |
| A selector is reported, but the app renders it | Add it to `extraPatterns`, or use `selector-drift-ignore`       |
| A class from a UI library is reported          | Install the library as a direct dependency, or `extraPatterns`  |
| Text from an API is reported                   | It is a warning. Silence it with `ignore`, or `text: "off"`     |
| Too much to fix at once                        | Set a kind to `"warn"` under `selectors`, then tighten it later |
| Many selectors are skipped                     | Their values only exist at runtime. `--verbose` shows where     |

## Limitations

The check is static and tuned to never fail on a selector that exists, so it can miss some drift:

- **Loose matches only prove a string exists.** `save` passes if `"save"` appears anywhere in
  source. `--strict` closes this.
- **Composed values are checked by their static part.** `revenue-card` passes because something
  renders `*-card`.
- **Patterns with no static text are dropped**, such as `` `${a}-${b}` ``. `--verbose` lists them.
- **All test attributes share one pool.** `[data-cy="save"]` passes if `save` is rendered as
  `data-test`.
- **A helper is only detected when the attribute name is written in its selector string.**
- **Ids and classes are only read from calls known to take a selector**, since `#fff` and `.json`
  are not selectors everywhere. A wrapper of your own is followed; a selector that is stored and
  used some other way is not.
- **Selectors are checked part by part.** `.menu .item` passes if both classes exist, wherever.
- **Generated class names can't be matched**: CSS Modules, styled-components and the like. Select
  those elements another way, or set `class: "off"`.
- **Text is matched as written.** Text built from pieces, or formatted at runtime, is a warning.
- **Tests in other languages are read as text**, so helpers and constants there are
  [not followed](#tests-in-java-kotlin-python-c-and-ruby).
- **The unused list is advisory** when selectors were skipped.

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

## License

[MIT](LICENSE)
