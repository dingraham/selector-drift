# selector-check

Find the selectors your UI tests use that your frontend no longer renders, before the tests run.

```
✖ 2 selectors used in tests but not found in source

  cypress/e2e/login.cy.ts:8:5
    el('login-submit-btn')
    → "login-submit-btn" is not rendered by any source file
      did you mean "login-submit-button"? (src/components/LoginForm.vue:9)

  e2e/todo.spec.ts:20:14
    filterButton('completed')
    → "filter-completed" is not rendered by any source file

412 selector uses in 38 test files (cypress + playwright), 1,204 source files (vue)
410 matched (371 exact, 31 pattern, 8 loose) · 2 missing · 5 skipped (--verbose to list)
Done in 84ms (1,240 cached, 2 analysed)
```

Someone renames `data-test="login-submit-btn"` in a component. Nothing fails until the end-to-end
suite runs, often hours later and on someone else's branch. `selector-check` reads your tests and
your source, without running either, and fails the commit that caused the drift.

It is built to sit in a pre-commit hook: a warm run on a project with 1,500 components and 300
spec files takes about 100 ms.

## Status

|                 | Supported                                                                                                                                                    |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Test frameworks | Cypress, Playwright, WebdriverIO, Selenium                                                                                                                   |
| Test languages  | JavaScript and TypeScript in full; Java, Python, C# and others for selectors written out as strings ([details](#tests-in-java-python-c-or-another-language)) |
| Frontends       | Vue, Nuxt, React, Next.js, Angular                                                                                                                           |

Requires Node.js 22 or later.

## Getting started

### 1. Install it in your frontend project

```sh
npm install --save-dev selector-check
```

### 2. Run it once by hand

```sh
npx selector-check --verbose
```

Most projects need no configuration. Your test framework and frontend are detected from
`package.json`, and these attributes are checked: `data-test`, `data-testid`, `data-test-id`,
`data-cy`, `data-qa`.

| If you use                      | Tests are read from                                                           | Source is read from                                 |
| ------------------------------- | ----------------------------------------------------------------------------- | --------------------------------------------------- |
| Cypress                         | `cypress/`, `src/**/*.cy.*`                                                   |                                                     |
| Playwright                      | `testDir` from `playwright.config`, otherwise `tests/`, `e2e/`, `playwright/` |                                                     |
| WebdriverIO                     | `test/`, `tests/`, `e2e/`                                                     |                                                     |
| Selenium (`selenium-webdriver`) | `test/`, `tests/`, `e2e/`                                                     |                                                     |
| Vue                             |                                                                               | `src/`                                              |
| Nuxt                            |                                                                               | `src/`, `app/`, `components/`, `pages/`, `layouts/` |
| React                           |                                                                               | `src/`                                              |
| Next.js                         |                                                                               | `src/`, `app/`, `components/`, `pages/`             |
| Angular                         |                                                                               | `src/` (templates and components)                   |

If your files live elsewhere, set `tests` and `source` in the [configuration](#configuration).

The first run usually leaves three kinds of result to settle:

- **Real drift.** The attribute was renamed or removed. Fix the test.
- **A helper it could not detect.** The summary shows fewer selector uses than you expect. List the
  helper under `helpers`.
- **A selector the check cannot see being rendered**, for example by a third-party component.
  Add it to `extraPatterns`, or put `// selector-check-ignore` above the line.

### 3. Add a script

```json
{
  "scripts": {
    "check:selectors": "selector-check"
  }
}
```

### 4. Enforce it

Most teams want both of these: the hook for fast feedback, CI as the gate.

**Pre-commit, with [husky](https://typicode.github.io/husky/)**

```sh
# .husky/pre-commit
npx selector-check --max-time 2000
```

`--max-time` makes the hook give up and exit 0 if the check is ever slower than the budget, so it
can never hold up a commit.

**Pre-commit, with [lint-staged](https://github.com/lint-staged/lint-staged)**

```json
{
  "lint-staged": {
    "{src,cypress,e2e,tests}/**/*": "selector-check --max-time 2000"
  }
}
```

lint-staged appends the staged file names; they are ignored. The check always looks at the whole
project, because deleting an attribute in one file breaks a test in another. Unchanged files are
served from a cache, so this stays fast.

**CI**

```yaml
- run: npm run check:selectors
```

Leave `--max-time` off in CI, where the check should always complete.

**Next to other linters**

It is an ordinary command with ordinary exit codes, so it chains like any other check:

```json
{
  "scripts": {
    "lint": "eslint . && knip && selector-check"
  }
}
```

## What it understands

### In tests

- **Raw attribute selectors**, wherever they appear: `cy.get('[data-test="save"]')`,
  `page.locator('[data-testid="save"]')`, `$('[data-test="save"]')`,
  `By.css('[data-cy^="row-"]')`.
- **XPath**: `By.xpath('//*[@data-test="save"]')`, including `contains(@data-test, "row")` and
  `starts-with(...)`.
- **Test-id queries**: Playwright's `getByTestId('save')` and the Testing Library queries of the
  same family (`findByTestId`, `queryByTestId`, and so on). If `playwright.config` sets
  `testIdAttribute`, that attribute is checked too.
- **Your own helpers, detected automatically.** If a function builds a selector from one of its
  parameters, its call sites are checked:

  ```ts
  // Cypress
  export const el = (name: string) => cy.get(`[data-test="${name}"]`);
  export const card = (name: string) => el(`${name}-card`); // helpers built on helpers too
  Cypress.Commands.add("getBySel", (name) => cy.get(`[data-test=${name}]`));

  // Playwright
  class TodoPage {
    constructor(private page: Page) {}
    item(id: number) {
      return this.page.getByTestId(`todo-${id}`);
    }
  }

  // Selenium
  export const byTest = (name: string) => By.css(`[data-test="${name}"]`);

  // WebdriverIO
  browser.addCommand("byTest", (name) => $(`[data-test="${name}"]`));
  ```

  `el('save')`, `card('revenue')`, `cy.getBySel('email')` and `todoPage.item(3)` are then checked
  as `save`, `revenue-card`, `email` and `todo-3`. The names don't matter: a helper is recognised
  by the selector it builds, not by what it is called.

  Detection needs the attribute name written in the selector string. A helper that lives in a
  package, or builds the selector as `` `[${ATTR}="${name}"]` ``, has to be listed under `helpers`
  in the config.

- **Values that aren't written inline**: constants, enums, object members, imports and re-exports,
  ternaries, loops over constant arrays, and functions that return selector strings.
- **Partly dynamic values.** ``el(`row-${id}`)`` is checked as the pattern `row-*`.

Selectors that are entirely dynamic (a value that only exists at runtime, or a regular expression)
can't be checked. They are counted as _skipped_ in the summary, and `--verbose` lists them, so the
blind spot stays visible.

### In source

Each selector is matched against what your source can render, in three tiers:

| Tier    | What it means                                     | Example in source                                         |
| ------- | ------------------------------------------------- | --------------------------------------------------------- |
| exact   | The value is written on a test attribute          | `<button data-test="save">`                               |
| pattern | A composed value on a test attribute              | ``data-testid={`${testId}-card`}`` matches `revenue-card` |
| loose   | The value appears as a string elsewhere in source | `TEST_IDS.save` defined in another file                   |

Attributes are read from:

- **Vue templates**: `data-test="x"`, `:data-test="..."`
- **JSX**: `data-testid="x"`, `data-testid={...}`
- **Angular templates**, in `.html` files and inline: `data-test="x"`, `[attr.data-test]="..."`,
  `attr.data-test="row-{{ id }}"`, `@HostBinding('attr.data-test')` and `host` metadata
- **Objects**: `{ 'data-testid': 'x' }`

Expressions are followed through ternaries, concatenation, template strings and string constants
or class fields declared in the same file. Props and inputs that hand a test id to a child
component (`dataTest`, `dataTestId`, `testId`) count as the attribute.

The pattern tier is what makes shared and nested components work: a `Card` component that appends
`-card` to whatever test id it receives matches every `*-card` selector.

The loose tier exists because attribute values are often passed through props, shared constants
and computed values before they reach the markup. It keeps the check from failing on a selector
the app really does render. Use `--strict` to turn it off if your values are always written on the
attribute.

## Unused test attributes

The check also runs in the other direction: it reports test attributes in your source that no
test selects.

```
3 test attributes in source not selected by any test

  src/components/Filters.tsx:2   filter-all
  src/components/TodoItem.tsx:4  todo-toggle
  src/components/Card.tsx:8      *-card-title
```

By default this is information, not a failure. The summary shows the count, `--verbose` lists
them, and the exit code is unaffected. Choose how strict to be with `--unused` or the `unused`
option:

| Mode             | What happens                                                 |
| ---------------- | ------------------------------------------------------------ |
| `warn` (default) | Counted in the summary, listed with `--verbose`, never fails |
| `error`          | Listed, and the check fails                                  |
| `off`            | Not looked for                                               |

It is not a failure by default because an unused attribute is rarely a bug, and most projects
have many of them the first time they run this: attributes used only by unit tests, by another
test suite, or by an analytics script. Once the list is clean, `unused: "error"` keeps it that
way.

A value counts as used when a test names it, when a partly dynamic selector covers it
(`row-*` covers `row-1`), or when it is the variable part of a composed attribute a test names:
if a card renders `*-card`, the selector `revenue-card` uses both `*-card` and `revenue`.

To keep an attribute that tests don't select, mark it where it is written:

```html
<!-- selector-check-ignore: read by the analytics script -->
<button data-test="checkout-cta">Buy</button>
```

The `ignore` option applies here too, so `ignore: ["analytics-*"]` covers a whole family.

## Options

```
-c, --config <file>   Config file (default: selector-check.config.{mjs,js,cjs,json})
    --cwd <dir>       Project root (default: current directory)
    --strict          Only accept values written on a test attribute
    --unused <mode>   Test attributes no test selects: warn (default), error or off
    --verbose         List skipped (fully dynamic) selectors and unused attributes
    --json            Print the result as JSON
    --no-cache        Analyse every file again
    --max-time <ms>   Give up after this long and exit 0
```

Exit codes: `0` every selector was found, `1` at least one is missing (or an attribute is
unused, with `--unused error`), `2` configuration error.

`--json` prints the full result (findings with file, line, column and suggestion, plus the
statistics) for tools that post review comments or build their own report.

## Configuration

Create `selector-check.config.mjs` in your project root, or add a `"selector-check"` key to
`package.json`. Every option is optional.

```js
import { defineConfig } from "selector-check";

export default defineConfig({
  // Attributes your tests select on
  attributes: ["data-test"],

  // Where things live
  tests: ["cypress/**/*.{ts,js}"],
  source: ["src/**/*.{vue,ts}"],
  exclude: ["src/legacy/**"],

  // Helpers that can't be detected automatically, e.g. ones imported from a package.
  // The attribute value is the first argument unless you say otherwise.
  helpers: ["byTestId", { name: "within", arg: 1 }],

  // Functions your tests pass values through before selecting. The check applies the same
  // function, so el(formatDataTest('Save Button')) is checked as "save-button".
  transforms: {
    formatDataTest: (value) => value.trim().toLowerCase().replace(/\s+/g, "-"),
  },

  // Values the app renders in ways the check can't see (a third-party component, say)
  extraPatterns: ["datepicker-*"],

  // Selectors to leave alone
  ignore: ["legacy-*"],

  strict: false,

  // Test attributes in source that no test selects: "warn", "error" or "off"
  unused: "warn",
});
```

To skip a single line, put a comment on it or on the line above:

```ts
// selector-check-ignore: only rendered behind a feature flag
el("beta-banner").should("not.exist");
```

### Tests and frontend in different places

Globs may point outside the project root, so tests kept apart from the frontend work as long as
both are checked out. Run the check from the test project and point `source` at the frontend:

```js
export default defineConfig({
  source: ["../frontend/src/**/*.{vue,ts}"],
});
```

In CI, check out both repositories side by side before running it.

### Tests in Java, Python, C# or another language

JavaScript and TypeScript tests are parsed, which is what makes helper detection and value
resolution possible. Test files in any other language are read as text. Point `tests` at them:

```js
export default defineConfig({
  tests: ["src/test/java/**/*.java"],
  source: ["../frontend/src/**/*.{html,ts}"],
});
```

In those files the check finds:

- selectors written out in one string: `By.cssSelector("[data-test='save']")`,
  `By.xpath("//*[@data-test='save']")`
- Playwright's `getByTestId("save")`, `get_by_test_id("save")` and `GetByTestId("save")`
- calls to helpers you list under `helpers`, when the value is a string literal in the first
  argument: `byTest("save")`

Interpolated parts (`{name}`, `${name}`, `%s`) become wildcards. A selector assembled by
concatenation, or a helper called with a variable, can't be read; concatenated selectors are
counted as skipped.

## Use it from code

```js
import { check } from "selector-check";

const result = await check({ cwd: process.cwd() });
if (!result.ok) {
  for (const finding of result.missing) {
    console.log(`${finding.file}:${finding.line}  ${finding.selector}`);
  }
}
```

`check` accepts every config option plus `cwd`, `config`, `cache` and `maxTime`.

## Limitations

This is a static check, and it is tuned to never fail a commit over a selector that does exist.
That means it can miss some drift:

- **Loose matches are existence checks.** If `'save'` appears anywhere in source as a string, the
  selector `save` passes, even if it is no longer bound to a test attribute. `--strict` closes
  this gap.
- **Composed values are checked by their static part.** `revenue-card` passes because something
  renders `*-card`; renaming only the `revenue` part is not caught.
- **Patterns with no static text are dropped.** A component that renders
  `` `${dataTest}-${type}` `` gives the check nothing to match on. `--verbose` lists these;
  describe what they render with `extraPatterns`.
- **All configured attributes share one pool.** A `[data-cy="save"]` selector passes if `save` is
  rendered as `data-test`.
- **Imports through path aliases** (`@/support/...`) are resolved by name: the value is used only
  if exactly one test file declares that name.
- **Tests in languages other than JavaScript and TypeScript are read as text.** Helpers are not
  detected and constants are not followed there; see
  [the section above](#tests-in-java-python-c-or-another-language).
- **The unused list is advisory.** "Used" means used by the test files this tool reads. If a
  selector could not be resolved (it is counted as skipped), the attribute it selects may be
  listed as unused; the report says so when that can have happened.
- **Component tests that render their own markup** are not meant to be checked. A unit test that
  renders `<div data-testid="x" />` inline and then queries for `x` would be reported, because
  test files are not source. Keep such files out of `tests`.

## Development

```sh
npm install
npm test          # unit tests and the fixture projects in test/fixtures
npm run typecheck
npm run bench     # times cold and warm runs on a generated 1,800-file project
```

Each supported combination has a small project under `test/fixtures` with drift planted in it;
the tests assert that exactly that drift is reported.

To try a local build against a real project:

```sh
npm run build
node bin/selector-check.js --cwd /path/to/project --verbose
```

## License

MIT
