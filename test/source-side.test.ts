import { describe, expect, it } from "vitest";
import { EL, missing } from "./helpers.js";

const spec = (...selectors: string[]) => ({
  "cypress/support/el.ts": EL,
  "cypress/e2e/a.cy.ts": `import { el } from '../support/el'\n${selectors.map((s) => `el('${s}')`).join("\n")}\n`,
});

describe("finding attributes in source", () => {
  it("reads static, bound and object-style attributes in Vue files", async () => {
    expect(
      await missing(
        {
          "src/A.vue": `
            <script setup lang="ts">
            const attrs = { 'data-test': 'from-object' }
            const props = { dataTest: 'from-prop' }
            </script>
            <template>
              <div data-test="static" />
              <div :data-test="'bound-literal'" />
              <div v-bind:data-test="ok ? 'bound-a' : 'bound-b'" />
              <div :data-test="'prefix-' + id" />
              <div :data-test="\`\${id}-suffix\`" />
              <Child dataTest="camel-prop" />
              <div v-bind="attrs" />
            </template>
          `,
          ...spec(
            "static",
            "bound-literal",
            "bound-a",
            "bound-b",
            "prefix-42",
            "x-suffix",
            "camel-prop",
            "from-object",
            "from-prop",
            "gone",
          ),
        },
        { strict: true },
      ),
    ).toEqual(["gone"]);
  });

  it("matches values composed across nested and shared components", async () => {
    expect(
      await missing(
        {
          "src/Card.vue":
            '<template><div :data-test="`${dataTest}-card`"><slot /></div></template>',
          "src/Page.vue": '<template><Card data-test="orders" /></template>',
          ...spec("orders-card", "orders", "orders-panel"),
        },
        { strict: true },
      ),
    ).toEqual(["orders-panel"]);
  });

  it("only trusts strings off the attribute when not strict", async () => {
    const files = {
      "src/ids.ts": `export const SAVE = 'save-button'\nexport const rowId = (n: number) => \`table-row-\${n}\``,
      "src/A.vue": '<template><button :data-test="SAVE" /></template>',
      ...spec("save-button", "table-row-3"),
    };
    expect(await missing(files)).toEqual([]);
    expect(await missing(files, { strict: true })).toEqual([
      "save-button",
      "table-row-3",
    ]);
  });

  it("reads attributes set through the dom", async () => {
    expect(
      await missing(
        {
          "src/widget.ts": `
            el.setAttribute('data-test', 'set-attribute')
            el.setAttribute("data-testid", \`row-\${id}-cell\`)
            el.dataset.test = 'by-dataset'
            el.dataset.testId = 'by-dataset-camel'
            $(el).attr('data-cy', 'by-jquery')
            el.setAttribute('aria-label', 'not-a-test-id')
            el.dataset.other = 'nor-this'
          `,
          ...spec(
            "set-attribute",
            "row-3-cell",
            "by-dataset",
            "by-dataset-camel",
            "by-jquery",
            "not-a-test-id",
            "nor-this",
          ),
        },
        { strict: true },
      ),
    ).toEqual(["nor-this", "not-a-test-id"]);
  });

  it("ignores patterns with no meaningful static text", async () => {
    expect(
      await missing({
        "src/A.vue":
          '<template><div :data-test="`${a}-${b}`" /><div :data-test="id" /></template>',
        ...spec("anything-at-all"),
      }),
    ).toEqual(["anything-at-all"]);
  });

  it("does not treat tests, stories or type declarations as source", async () => {
    expect(
      await missing({
        "src/A.vue": '<template><div data-test="real" /></template>',
        "src/A.spec.ts": `mount('<div data-test="only-in-unit-test" />')`,
        "src/A.stories.ts": `export const args = { dataTest: 'only-in-story' }`,
        "src/types.d.ts": `declare const x: 'only-in-types'`,
        ...spec("real", "only-in-unit-test", "only-in-story", "only-in-types"),
      }),
    ).toEqual(["only-in-story", "only-in-types", "only-in-unit-test"]);
  });

  it("honours extraPatterns and ignore", async () => {
    expect(
      await missing(
        {
          "src/A.vue": '<template><div data-test="real" /></template>',
          ...spec(
            "real",
            "third-party-widget",
            "vendor-menu",
            "legacy-thing",
            "gone",
          ),
        },
        {
          extraPatterns: ["third-party-widget", "vendor-*"],
          ignore: ["legacy-*"],
        },
      ),
    ).toEqual(["gone"]);
  });
});
