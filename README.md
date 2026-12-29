# selector-check

Find the selectors your UI tests use that your frontend no longer renders, before the tests run.

```
✖ 2 selectors used in tests but not found in source

  cypress/e2e/login.cy.ts:8:5
    el('login-submit-btn')
    → "login-submit-btn" is not rendered by any source file
      did you mean "login-submit-button"? (src/components/LoginForm.vue:9)

  cypress/e2e/dashboard.cy.ts:25:7
    el(status)
    → "status-archived" is not rendered by any source file

412 selector uses in 38 test files (cypress), 1,204 source files (vue)
410 matched (371 exact, 31 pattern, 8 loose) · 2 missing · 5 skipped (--verbose to list)
Done in 84ms (1,240 cached, 2 analysed)
```

Someone renames `data-test="login-submit-btn"` in a component. Nothing fails until the end-to-end
suite runs, often hours later and on someone else's branch. `selector-check` reads your tests and
your source, without running either, and fails the commit that caused the drift.

It is built to sit in a pre-commit hook: a warm run on a project with 1,500 components and 300
spec files takes about 100 ms.

## Status

|                 | Supported now | Planned                                             |
| --------------- | ------------- | --------------------------------------------------- |
| Test frameworks | Cypress       | Playwright, Selenium / WebdriverIO, Testing Library |
| Frontends       | Vue           | React, Angular                                      |

## Quick start

```sh
npm install --save-dev selector-check
npx selector-check
```

With Cypress and Vue in your `package.json`, there is nothing to configure. It looks for tests in
`cypress/` and source in `src/`, and checks the attributes `data-test`, `data-testid`,
`data-test-id`, `data-cy` and `data-qa`.

Requires Node.js 22 or later.

## What it understands

### In tests

- **Raw attribute selectors**, wherever they appear: `cy.get('[data-test="save"]')`,
  `.find('[data-cy^="row-"]')`.
- **Your own helpers, detected automatically.** If a function builds an attribute selector from a
  parameter, its call sites are checked:

  ```ts
  export const el = (name: string) => cy.get(`[data-test="${name}"]`);
  export const card = (name: string) => el(`${name}-card`); // helpers built on helpers too

  Cypress.Commands.add("getBySel", (name) => cy.get(`[data-test=${name}]`));

  class DashboardPage {
    widget(name: string) {
      return cy.get(`[data-test="${name}-widget"]`);
    }
  }
  ```

  `el('save')`, `card('revenue')`, `cy.getBySel('email')` and `page.widget('sales')` are then
  checked as `save`, `revenue-card`, `email` and `sales-widget`. The names don't matter: a
  helper is recognised by the selector string it builds, not by what it is called.

  Detection needs the attribute name written in that string. A helper that lives in a package,
  or builds the selector as `` `[${ATTR}="${name}"]` ``, has to be listed under `helpers` in
  the config.

- **Values that aren't written inline**: constants, enums, object members, imports and re-exports,
  ternaries, loops over constant arrays, and functions that return selector strings.
- **Partly dynamic values.** ``el(`row-${id}`)`` is checked as the pattern `row-*`.

Selectors that are entirely dynamic (a value that only exists at runtime) can't be checked. They
are counted as _skipped_ in the summary, and `--verbose` lists them, so the blind spot stays
visible.

### In source

Each selector is matched against what your source can render, in three tiers:

| Tier    | What it means                                     | Example in source                                          |
| ------- | ------------------------------------------------- | ---------------------------------------------------------- |
| exact   | The value is written on a test attribute          | `<button data-test="save">`                                |
| pattern | A composed value on a test attribute              | ``:data-test="`${dataTest}-card`"`` matches `revenue-card` |
| loose   | The value appears as a string elsewhere in source | `const SAVE = 'save'` bound later with `:data-test="SAVE"` |

The pattern tier is what makes shared and nested components work: a `Card` component that appends
`-card` to whatever `data-test` it receives matches every `*-card` selector.

The loose tier exists because attribute values are often passed through props, constants and
computed values before they reach the template. It keeps the check from failing on a selector the
app really does render. Use `--strict` to turn it off if your values are always written on the
attribute.

## Use it in a pre-commit hook

The check always looks at the whole project, because deleting an attribute in one file breaks a
test in another. Unchanged files are served from a cache, so this stays fast.

**husky**

```sh
# .husky/pre-commit
npx selector-check --max-time 2000
```

**lint-staged**

```json
{
  "lint-staged": {
    "{src,cypress}/**/*": "selector-check --max-time 2000"
  }
}
```

lint-staged appends the staged file names; they are ignored.

**GitHub Actions**

```yaml
- run: npx selector-check
```

`--max-time` makes the hook give up and exit 0 if the check is ever slower than the budget, so it
can never hold up a commit. Leave it off in CI, where the check should always complete.

## Options

```
-c, --config <file>   Config file (default: selector-check.config.{mjs,js,cjs,json})
    --cwd <dir>       Project root (default: current directory)
    --strict          Only accept values written on a test attribute
    --verbose         List skipped (fully dynamic) selectors
    --json            Print the result as JSON
    --no-cache        Analyse every file again
    --max-time <ms>   Give up after this long and exit 0
```

Exit codes: `0` every selector was found, `1` at least one is missing, `2` configuration error.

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
});
```

To skip a single line, put a comment on it or on the line above:

```ts
// selector-check-ignore: only rendered behind a feature flag
el("beta-banner").should("not.exist");
```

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

## Development

```sh
npm install
npm test          # unit tests and the fixture projects in test/fixtures
npm run bench     # times cold and warm runs on a generated 1,800-file project
```

Each supported combination has a small project under `test/fixtures` with drift planted in it;
the tests assert that exactly that drift is reported.

## License

MIT
