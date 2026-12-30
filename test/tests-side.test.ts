import { describe, expect, it } from "vitest";
import { check } from "../src/index.js";
import { EL, missing, project } from "./helpers.js";

const SRC = {
  "src/App.vue":
    '<template><div data-test="present" /><div data-test="also-present" /></template>',
};

describe("finding selectors in tests", () => {
  it("reads raw attribute selectors, including operators", async () => {
    expect(
      await missing({
        ...SRC,
        "cypress/e2e/a.cy.ts": `
          cy.get('[data-test="present"]')
          cy.get("[data-test='gone']")
          cy.get('[data-test=unquoted-gone]')
          cy.get('button[data-test^="also-"]')
          cy.get('[data-test^="nope-"]')
          cy.get('[data-test*="rese"]')
          cy.get('[data-test]')
        `,
      }),
    ).toEqual(["gone", "nope-*", "unquoted-gone"]);
  });

  it("reads selectors built by concatenation", async () => {
    expect(
      await missing({
        ...SRC,
        "cypress/e2e/a.cy.ts": `
          const name = 'gone'
          cy.get('[data-test="' + name + '"]')
          cy.get('[data-test="' + 'present' + '"]')
        `,
      }),
    ).toEqual(["gone"]);
  });

  it("checks other test attributes by default", async () => {
    expect(
      await missing({
        "src/App.vue":
          '<template><div data-cy="present" /><div data-testid="here" /></template>',
        "cypress/e2e/a.cy.ts": `
          cy.get('[data-cy="present"]')
          cy.get('[data-cy="gone"]')
          cy.get('[data-testid="here"]')
        `,
      }),
    ).toEqual(["gone"]);
  });

  it("reports the right line in files with non-ASCII text", async () => {
    const result = await check({
      cache: false,
      cwd: project({
        ...SRC,
        "cypress/e2e/a.cy.ts": `// héllo wörld ✓ 日本語\nconst s = '✓✓✓'\ncy.get('[data-test="gone"]')\n`,
      }),
    });
    expect(result.missing[0]).toMatchObject({ line: 3, column: 8 });
  });

  it("skips lines marked selector-drift-ignore", async () => {
    expect(
      await missing({
        ...SRC,
        "cypress/e2e/a.cy.ts": `
          cy.get('[data-test="gone-a"]') // selector-drift-ignore
          // selector-drift-ignore: behind a feature flag
          cy.get('[data-test="gone-b"]')
          cy.get('[data-test="gone-c"]')
        `,
      }),
    ).toEqual(["gone-c"]);
  });
});

describe("resolving values", () => {
  const run = (spec: string, extra: Record<string, string> = {}) =>
    missing({
      ...SRC,
      "cypress/support/el.ts": EL,
      ...extra,
      "cypress/e2e/a.cy.ts": spec,
    });

  it("follows constants, enums, objects and ternaries", async () => {
    expect(
      await run(`
        import { el } from '../support/el'
        const A = 'gone-const'
        enum E { One = 'gone-enum', Two = 'present' }
        const S = { nested: { deep: 'gone-object' }, ok: 'present' } as const
        declare const flag: boolean
        el(A); el(E.One); el(E.Two); el(S.nested.deep); el(S.ok)
        el(flag ? 'present' : 'gone-ternary')
      `),
    ).toEqual(["gone-const", "gone-enum", "gone-object", "gone-ternary"]);
  });

  it("follows loops over constant arrays", async () => {
    expect(
      await run(`
        import { el } from '../support/el'
        const NAMES = ['present', 'gone-foreach']
        NAMES.forEach((name) => el(name))
        for (const name of ['also-present', 'gone-forof']) el(name)
        const ROWS = [{ id: 'present' }, { id: 'gone-row' }]
        ROWS.forEach((row) => el(row.id))
        ROWS.forEach(({ id }) => el(id))
        Object.values({ a: 'present', b: 'gone-values' }).forEach((v) => el(v))
      `),
    ).toEqual([
      "gone-foreach",
      "gone-forof",
      "gone-row",
      "gone-row",
      "gone-values",
    ]);
  });

  it("inlines factory functions with their arguments", async () => {
    expect(
      await run(`
        import { el } from '../support/el'
        const make = (kind: string, suffix = 'present') => \`\${kind}-\${suffix}\`
        function pick(kind: string) {
          switch (kind) {
            case 'a': return 'present'
            default: return 'gone-switch'
          }
        }
        const opts = ({ name, tail = 'present' }: { name: string; tail?: string }) => name + '-' + tail
        el(make('also'))
        el(make('gone', 'factory'))
        el(pick('a'))
        el(opts({ name: 'also' }))
        el(opts({ name: 'gone', tail: 'opts' }))
      `),
    ).toEqual(["gone-factory", "gone-opts", "gone-switch"]);
  });

  it("follows imports, re-exports, namespaces and default exports", async () => {
    expect(
      await run(
        `
        import { el } from '../support/el'
        import { GONE, OK as RENAMED } from '../support'
        import * as names from '../support/names'
        import defaults from '../support/defaults'
        import { ALIASED } from '@support/names'
        el(GONE); el(RENAMED); el(names.GONE_NS); el(defaults.gone); el(ALIASED)
      `,
        {
          "cypress/support/index.ts": `export * from './names'\nexport { OK } from './names.js'\n`,
          "cypress/support/names.ts": `
            export const GONE = 'gone-reexport'
            export const OK = 'present'
            export const GONE_NS = 'gone-namespace'
            export const ALIASED = 'gone-alias'
          `,
          "cypress/support/defaults.ts": `export default { gone: 'gone-default' }`,
        },
      ),
    ).toEqual([
      "gone-alias",
      "gone-default",
      "gone-namespace",
      "gone-reexport",
    ]);
  });

  it("applies configured transforms", async () => {
    expect(
      await missing(
        {
          ...SRC,
          "cypress/support/el.ts": EL,
          "cypress/e2e/a.cy.ts": `
            import { el } from '../support/el'
            el(format('Also Present')); el(format('Gone Thing'))
          `,
        },
        {
          transforms: {
            format: (value) => value.toLowerCase().replaceAll(" ", "-"),
          },
        },
      ),
    ).toEqual(["gone-thing"]);
  });

  it("leaves unknown values dynamic instead of guessing", async () => {
    const result = await check({
      cache: false,
      cwd: project({
        ...SRC,
        "cypress/support/el.ts": EL,
        "cypress/e2e/a.cy.ts": `
          import { el } from '../support/el'
          import { fromPackage } from 'some-package'
          el(fromPackage)
          el(window.localStorage.getItem('x'))
          cy.wrap(1).then((value) => el(value))
          cy.wrap(1).then((value) => el(\`gone-\${value}\`))
        `,
      }),
    });
    expect(result.skipped).toHaveLength(3);
    expect(result.missing.map((f) => f.selector)).toEqual(["gone-*"]);
  });
});

describe("detecting helpers", () => {
  const run = (files: Record<string, string>, options = {}) =>
    missing({ ...SRC, ...files }, options);

  it("detects wrappers of wrappers, methods and custom commands", async () => {
    expect(
      await run({
        "cypress/support/el.ts": `
          ${EL}
          export const inPanel = (name: string) => el(\`\${name}-present\`)
          export function deep(name: string) { return inPanel(name) }
        `,
        "cypress/support/commands.ts": `
          Cypress.Commands.add('sel', (s: string) => cy.get(\`[data-test="\${s}"]\`))
          Cypress.Commands.add('child', { prevSubject: 'element' }, (subject, s: string) =>
            cy.wrap(subject).find(\`[data-test="\${s}"]\`))
        `,
        "cypress/pages/Page.ts": `
          export class Page {
            item(name: string) { return cy.get(\`[data-test="\${name}"]\`) }
            open = (name: string) => this.item(name).click()
          }
        `,
        "cypress/e2e/a.cy.ts": `
          import { deep, inPanel } from '../support/el'
          import { Page } from '../pages/Page'
          const page = new Page()
          inPanel('also'); inPanel('gone-wrapper')
          deep('also'); deep('gone-deep')
          cy.sel('present'); cy.sel('gone-command')
          cy.sel('present').child('gone-child')
          page.item('present'); page.item('gone-method')
          page.open('gone-open')
        `,
      }),
    ).toEqual([
      "gone-child",
      "gone-command",
      "gone-deep-present",
      "gone-method",
      "gone-open",
      "gone-wrapper-present",
    ]);
  });

  it("does not mistake unrelated functions for helpers", async () => {
    const result = await check({
      cache: false,
      // Ids and classes are checked in their own right; here only test ids are looked at
      selectors: { id: "off", class: "off" },
      cwd: project({
        ...SRC,
        "cypress/support/el.ts": EL,
        // A local helper named `check` in one spec...
        "cypress/e2e/a.cy.ts": `
          import { el } from '../support/el'
          describe('a', () => {
            const check = (name: string) => el(name)
            it('x', () => { check('present') })
          })
        `,
        // ...must not turn another spec's unrelated `check` into a selector
        "cypress/e2e/b.cy.ts": `
          const check = (value: string) => expect(value).to.be.a('string')
          check('not-a-selector')
          const el = (id: string) => document.getElementById(id)
          el('not-a-selector-either')
        `,
        // A page object method named like a framework method must not hijack cy.get()
        "cypress/pages/Page.ts": `
          export class Page {
            get(name: string) { return cy.get(\`[data-test="\${name}"]\`) }
          }
          cy.get('.some-class')
          cy.get('#some-id')
        `,
      }),
    });
    expect(result.missing).toEqual([]);
    // check('present') is checked; the selector inside Page.get() stays an unchecked dynamic use
    expect(result.stats.uses).toBe(2);
    expect(result.stats.matched.exact).toBe(1);
    expect(result.skipped.map((site) => site.file)).toEqual([
      "cypress/pages/Page.ts",
    ]);
  });

  it("does not guess between unrelated methods that share a name", async () => {
    const result = await check({
      cache: false,
      cwd: project({
        ...SRC,
        "cypress/pages/A.ts": `export class A { open(name: string) { return cy.get(\`[data-test="\${name}"]\`) } }`,
        "cypress/pages/B.ts": `export class B { open(url: string) { return cy.visit(url) } }`,
        "cypress/e2e/a.cy.ts": `new B().open('/not-a-selector')`,
      }),
    });
    expect(result.missing).toEqual([]);
  });

  it("accepts helpers it cannot detect through config", async () => {
    const files = {
      "cypress/e2e/a.cy.ts": `byTest('present'); byTest('gone'); within('x', 'gone-second')`,
    };
    expect(await run(files)).toEqual([]);
    expect(
      await run(files, { helpers: ["byTest", { name: "within", arg: 1 }] }),
    ).toEqual(["gone", "gone-second"]);
  });
});
