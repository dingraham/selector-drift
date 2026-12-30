// Generates a synthetic Cypress + Vue project and times cold, warm and one-file-changed runs.
// Usage: npm run bench [-- <sourceFiles> <testFiles>]
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { check } from "../dist/index.js";

const sourceCount = Number(process.argv[2] ?? 1500);
const testCount = Number(process.argv[3] ?? 300);
const perFile = 30;

const cwd = mkdtempSync(path.join(os.tmpdir(), "selector-drift-bench-"));
const write = (rel, content) => {
  const file = path.join(cwd, rel);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, content);
};

write("package.json", '{"devDependencies":{"cypress":"*","vue":"*"}}');
write("node_modules/.keep", "");
write(
  "cypress/support/el.ts",
  'export const el = (s: string) => cy.get(`[data-test="${s}"]`)\nexport const card = (s: string) => el(`${s}-card`)\n',
);

const filler = Array.from(
  { length: 60 },
  (_, i) =>
    `const value${i} = computed(() => props.items.filter((item) => item.kind === 'kind-${i}'))`,
).join("\n");
for (let f = 0; f < sourceCount; f++) {
  const attrs = Array.from(
    { length: perFile / 5 },
    (_, i) =>
      `    <button data-test="c${f}-action-${i}" class="btn btn-primary">Go</button>`,
  ).join("\n");
  write(
    `src/components/group${f % 40}/Component${f}.vue`,
    `<script setup lang="ts">\nimport { computed } from 'vue'\nconst props = defineProps<{ items: { kind: string }[]; dataTest: string }>()\n${filler}\n</script>\n\n<template>\n  <section :data-test="\`\${dataTest}-panel${f}\`">\n${attrs}\n  </section>\n</template>\n`,
  );
}
for (let f = 0; f < testCount; f++) {
  const lines = Array.from({ length: perFile }, (_, i) => {
    const component = (f * 7 + i) % sourceCount;
    return i % 6 === 0
      ? `    el(\`\${name}-panel${component}\`).should('exist')`
      : `    el('c${component}-action-${i % (perFile / 5)}').click()`;
  }).join("\n");
  write(
    `cypress/e2e/area${f % 20}/spec${f}.cy.ts`,
    `import { el } from '../../support/el'\n\ndescribe('spec ${f}', () => {\n  const name = 'thing'\n  it('works', () => {\n${lines}\n  })\n})\n`,
  );
}

const time = async (label, options) => {
  const started = performance.now();
  const result = await check({ cwd, ...options });
  const ms = performance.now() - started;
  console.log(
    `${label.padEnd(22)} ${ms.toFixed(0).padStart(6)} ms   ` +
      `${result.stats.uses} uses, ${result.stats.missing} missing, ${result.stats.cacheMisses} files analysed`,
  );
  return ms;
};

console.log(
  `${sourceCount} source files, ${testCount} test files, ${testCount * perFile} selector uses\n`,
);
const cold = Math.min(
  await time("cold (no cache)", { cache: false }),
  await time("cold (writes cache)", {}),
);
const warm = await time("warm", {});
write(
  "src/components/group0/Component0.vue",
  '<template><div data-test="changed" /></template>',
);
write(
  "cypress/e2e/area0/spec0.cy.ts",
  "import { el } from '../../support/el'\nel('changed')\n",
);
const changed = await time("warm, 2 files changed", {});
rmSync(cwd, { recursive: true, force: true });

// Budgets: the pre-commit path has to stay comfortably interactive, and the first run (a fresh
// clone, CI without a restored cache) must not creep up unnoticed. Cold is the faster of two
// runs, to keep one slow disk read from failing the build.
const budget = Number(process.env.SELECTOR_DRIFT_BENCH_BUDGET_MS ?? 500);
const coldBudget = Number(
  process.env.SELECTOR_DRIFT_BENCH_COLD_BUDGET_MS ?? 600,
);
let failed = false;
if (Math.max(warm, changed) > budget) {
  console.error(`\nWarm run exceeded the ${budget}ms budget`);
  failed = true;
}
if (cold > coldBudget) {
  console.error(`\nCold run exceeded the ${coldBudget}ms budget`);
  failed = true;
}
if (failed) process.exit(1);
