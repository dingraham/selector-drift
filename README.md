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

Rename a `data-test` attribute and nothing fails until the end-to-end suite runs. `selector-drift`
reads your tests and your source and fails the commit that broke them.

- **Zero config** for Cypress, Playwright, WebdriverIO, Selenium and
  [eight more](#usage), against Vue, React, Angular, Svelte and [others](#usage)
- **Every kind of selector**: test attributes, ids, classes, `name` attributes and visible text
- **Fast**: about 100 ms on 1,800 files, so it fits in a pre-commit hook
- **Follows your helpers**: `el('save')`, page objects and custom commands, with no setup
- **Actionable**: file, line and a "did you mean" for every finding
- **Both directions**: also lists test attributes that no test selects

## Install

```sh
npm install --save-dev selector-drift
```

Requires Node.js 22 or later.

## Usage

```sh
npx selector-drift
```

Your frameworks are detected from `package.json`. These test attributes are checked: `data-test`,
`data-testid`, `data-test-id`, `data-cy`, `data-qa`, along with the `testIdAttribute` set in a
Playwright or Vitest config. Ids, classes, `name` attributes and text are checked too: see
[selector kinds](#selector-kinds).

**Test frameworks**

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

**Frontends**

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
| Ember               | `app/`                                              |

A project with several of these, such as Cypress and Playwright side by side, gets all of them.
Files somewhere else? Set `tests` and `source` in the [configuration](#configuration).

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

## What it finds

### In tests

| Selector                | Example                                                              |
| ----------------------- | -------------------------------------------------------------------- |
| CSS attribute selectors | `cy.get('[data-test="save"]')`, `$('[data-test^="row-"]')`           |
| XPath                   | `By.xpath('//*[@data-test="save"]')`                                 |
| Test-id queries         | `page.getByTestId('save')`, `findByTestId('save')`                   |
| Ids and classes         | `cy.get('#save')`, `page.locator('.menu.open')`, `By.id('save')`     |
| `name` attributes       | `$('input[name="email"]')`, `By.name('email')`                       |
| Text and labels         | `cy.contains('Sign in')`, `getByRole('button', { name: 'Sign in' })` |
| Assertions              | `toHaveClass('open')`, `.should('have.attr', 'name', 'email')`       |
| Your own helpers        | `el('save')`, `cy.getBySel('save')`, `todoPage.item(3)`              |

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

Values are followed through constants, enums, objects, imports, ternaries and loops. A partly
dynamic value such as ``el(`row-${id}`)`` is checked as `row-*`. A value only known at runtime is
counted as skipped; `--verbose` lists those.

> There are many ways to write tests. If yours uses a pattern that isn't picked up,
> [open an issue](https://github.com/dingraham/selector-drift/issues) or
> [contribute it](#contributing).

### In source

Attributes are read from Vue, Svelte, Astro, Ember and Angular templates, JSX, Lit templates and
plain HTML. Each selector is matched in three tiers:

| Tier    | Meaning                       | Example in source                                    |
| ------- | ----------------------------- | ---------------------------------------------------- |
| exact   | Written on a test attribute   | `<button data-test="save">`                          |
| pattern | Composed on a test attribute  | ``:data-test="`${id}-card`"`` matches `revenue-card` |
| loose   | Appears as a string elsewhere | `const SAVE = "save"` in a constants file            |

The pattern tier is how shared components work: a `Card` that appends `-card` to the id it is given
matches every `*-card` selector. The loose tier avoids failing on values that reach the attribute
through props or shared constants; `--strict` turns it off.

## Selector kinds

Test attributes are the selectors least likely to drift, but few suites use nothing else. Every
kind is checked, each at its own level:

| Kind           | In reports       | Default | Found in source as                                     |
| -------------- | ---------------- | ------- | ------------------------------------------------------ |
| Test attribute | `save`           | `error` | `data-test="save"`                                     |
| Id             | `#save`          | `error` | `id="save"`, `:id`, `[id]`, `<label for="save">`       |
| Class          | `.menu`          | `error` | `class="menu"`, `className`, `:class`, `clsx('menu')`  |
| `name`         | `[name="email"]` | `error` | `name="email"`, `:name`, `[name]`, `register('email')` |
| Text           | `"Sign in"`      | `warn`  | The text itself, in a component or a translation file  |

Angular's `formControlName` is checked like `name`, as `[formcontrolname="email"]`. `error` fails
the check, `warn` reports without failing and `off` stops looking:

```js
export default defineConfig({
  selectors: { class: "warn", text: "off" },
});
```

**Ids and classes** are read wherever each framework writes them: static and bound attributes,
class objects and arrays, `[class.open]`, `class:open`, `classList`, `clsx`/`cva`-style calls, and
class lists kept in a variable of the same file. A class or id that only a stylesheet names is a
loose match. So is one that a direct dependency styles or renders, such as `.ant-btn` or
`.MuiButton-root`; no need to list those.

**Text** is searched for across your source and translation files (`locales/`, `i18n/`,
`messages/` and the like). It warns by default because text also comes from an API, and a warning
there is not drift. Text a test types in, mocks or renders itself is left out, and so is text in an
assertion such as `toHaveText()`.

**Tags, states and positions** say nothing about your source and are skipped: `button`,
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
attribute, `#save` for an id, `.menu` for a class, `[name="email"]` for a name and `"Sign in"` for
text. `*` is a wildcard.

Globs may point outside the project root (`../frontend/src/**`), for tests kept in a separate
repository.

Skip a single line with a comment on it or on the line above:

```ts
// selector-drift-ignore: only rendered behind a feature flag
el("beta-banner").should("not.exist");
```

## Java, Python, C# and other languages

JavaScript and TypeScript tests are parsed. Test files in any other language are read as text, so
point `tests` at them:

```js
export default defineConfig({
  tests: ["src/test/java/**/*.java"],
  source: ["../frontend/src/**/*.{html,ts}"],
});
```

| Found                           | Example                                                                      |
| ------------------------------- | ---------------------------------------------------------------------------- |
| Selectors written in one string | `By.cssSelector("[data-test='save']")`, `By.xpath("//*[@data-test='save']")` |
| Playwright test-id queries      | `getByTestId("save")`, `get_by_test_id("save")`, `GetByTestId("save")`       |
| Helpers listed under `helpers`  | `byTest("save")`                                                             |

Helpers are not detected and constants are not followed. A selector built by concatenation is
counted as skipped.

## API

```js
import { check } from "selector-drift";

const result = await check({ cwd: process.cwd() });

for (const finding of result.missing) {
  console.log(`${finding.file}:${finding.line}  ${finding.selector}`);
}
```

`check` takes every config option, plus `cwd`, `config`, `cache` and `maxTime`.

## Troubleshooting

| Symptom                                        | Fix                                                             |
| ---------------------------------------------- | --------------------------------------------------------------- |
| Fewer selectors found than you expect          | A helper was not detected. List it under `helpers`              |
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
- **All attributes share one pool.** `[data-cy="save"]` passes if `save` is rendered as `data-test`.
- **A helper is only detected when the attribute name is written in its selector string.**
- **Ids and classes are only read from calls known to take a selector**, since `#fff` and `.json`
  are not selectors everywhere. A wrapper of your own is followed; a selector that is stored and
  used some other way is not.
- **Selectors are checked part by part.** `.menu .item` passes if both classes exist, wherever.
- **Generated class names can't be matched**: CSS Modules, styled-components and the like. Select
  those elements another way, or set `class: "off"`.
- **Text is matched as written.** Text built from pieces, or formatted at runtime, is a warning.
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
every test framework against every frontend. To try a build against a real project:

```sh
npm run build
node bin/selector-drift.js --cwd /path/to/project --verbose
```

## License

[MIT](LICENSE)
