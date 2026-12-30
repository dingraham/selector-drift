/**
 * A project that is one package of a workspace: its components are kept in other packages,
 * and its globs may point outside its own folder.
 */
import path from "node:path";
import { describe, expect, it } from "vitest";
import { check, type CheckOptions } from "../src/index.js";
import { pnpmPackages } from "../src/workspace.js";
import { project } from "./helpers.js";

const manifest = (name: string, dependencies: string[] = []) =>
  JSON.stringify({
    name,
    dependencies: Object.fromEntries(dependencies.map((dep) => [dep, "*"])),
  });

const spec = (...ids: string[]) =>
  `import { test } from '@playwright/test'
   test('a', async ({ page }) => {
     ${ids.map((id) => `await page.getByTestId('${id}').click()`).join("\n")}
   })`;

/** `apps/web` renders a button from `packages/ui`, which builds on `packages/core`. */
const workspace = {
  "package.json": `{ "private": true, "workspaces": ["apps/*", "packages/*"] }`,
  "apps/web/package.json": manifest("web", [
    "@playwright/test",
    "react",
    "@acme/ui",
  ]),
  "apps/web/src/App.tsx": `export const App = () => <main data-testid="app" />`,
  "packages/ui/package.json": manifest("@acme/ui", ["@acme/core"]),
  "packages/ui/components/Button.tsx": `export const Button = () => <button data-testid="save" />`,
  "packages/core/package.json": manifest("@acme/core"),
  "packages/core/src/Field.tsx": `export const Field = () => <input data-testid="field" />`,
  "packages/admin/package.json": manifest("@acme/admin"),
  "packages/admin/src/Panel.tsx": `export const Panel = () => <div data-testid="panel" />`,
};

const run = async (
  files: Record<string, string>,
  dir: string,
  options: CheckOptions = {},
) => {
  const result = await check({
    cwd: path.join(project(files), dir),
    cache: false,
    strict: true,
    ...options,
  });
  return {
    missing: result.missing.map((finding) => finding.selector).sort(),
    source: result.detected.source,
  };
};

describe("globs that leave the project", () => {
  it("reads a folder outside the root beside a glob that starts with a wildcard", async () => {
    const files = {
      "app/package.json": manifest("app", ["@playwright/test", "react"]),
      "app/e2e/a.spec.ts": spec("save", "page", "gone"),
      "app/pages/Page.tsx": `export const Page = () => <main data-testid="page" />`,
      "shared/Button.tsx": `export const Button = () => <button data-testid="save" />`,
    };
    for (const source of [
      ["{pages,lib}/**/*.tsx", "../shared/**/*.tsx"],
      ["**/*.tsx", "../shared/**/*.tsx"],
      ["../shared/**/*.tsx", "pages/**/*.tsx"],
    ]) {
      const { missing } = await run(files, "app", {
        tests: ["e2e/**/*.ts"],
        source,
      });
      expect(missing).toEqual(["gone"]);
    }
  });
});

describe("packages of the same workspace", () => {
  it("reads the packages the project depends on, and theirs", async () => {
    const { missing, source } = await run(
      {
        ...workspace,
        "apps/web/e2e/a.spec.ts": spec("app", "save", "field", "panel"),
      },
      "apps/web",
    );
    // Nothing of `apps/web` depends on `@acme/admin`, so what it renders is not the app's
    expect(missing).toEqual(["panel"]);
    expect(source).toBe("react + 2 workspace packages");
  });

  it("reads a pnpm workspace", async () => {
    const { missing } = await run(
      {
        ...workspace,
        "package.json": `{ "private": true }`,
        "pnpm-workspace.yaml": `packages:\n  - 'apps/*'\n  # the libraries\n  - "packages/*"\n  - '!packages/core'\ncatalog:\n  react: ^19.0.0\n`,
        "apps/web/e2e/a.spec.ts": spec("app", "save", "field"),
      },
      "apps/web",
    );
    // Left out of the workspace, so `@acme/core` comes from a registry
    expect(missing).toEqual(["field"]);
    expect(pnpmPackages(`packages: ['apps/*', "libs/**"]`)).toEqual([
      "apps/*",
      "libs/**",
    ]);
    expect(pnpmPackages(`onlyBuiltDependencies:\n  - esbuild\n`)).toBe(
      undefined,
    );
  });

  it("does not take a package's own tests for what it renders", async () => {
    const { missing } = await run(
      {
        ...workspace,
        "packages/ui/e2e/button.spec.ts": spec("stale"),
        "packages/ui/components/Button.test.tsx": `screen.getByTestId('stale')`,
        "apps/web/e2e/a.spec.ts": spec("save", "stale"),
      },
      "apps/web",
      { strict: false },
    );
    expect(missing).toEqual(["stale"]);
  });

  it("leaves the workspace alone when `source` is set", async () => {
    const { missing, source } = await run(
      { ...workspace, "apps/web/e2e/a.spec.ts": spec("app", "save") },
      "apps/web",
      { source: ["src/**/*.tsx"] },
    );
    expect(missing).toEqual(["save"]);
    expect(source).toBe("custom");
  });

  it("ignores a workspace the project is not part of", async () => {
    const { missing, source } = await run(
      {
        ...workspace,
        "tools/site/package.json": manifest("site", [
          "@playwright/test",
          "react",
          "@acme/ui",
        ]),
        "tools/site/src/App.tsx": `export const App = () => <main data-testid="app" />`,
        "tools/site/e2e/a.spec.ts": spec("app", "save"),
      },
      "tools/site",
    );
    expect(missing).toEqual(["save"]);
    expect(source).toBe("react");
  });

  it("reads every package when started at the root", async () => {
    const { missing, source } = await run(
      {
        ...workspace,
        "package.json": `{ "workspaces": ["apps/*", "packages/*"], "devDependencies": { "@playwright/test": "*" } }`,
        "playwright.config.ts": `export default { testDir: './apps/web/e2e' }`,
        "apps/web/e2e/a.spec.ts": spec("app", "save", "field", "panel", "gone"),
      },
      ".",
    );
    expect(missing).toEqual(["gone"]);
    expect(source).toBe("default + 4 workspace packages");
  });

  it("says where to run when the root has no tests of its own", async () => {
    await expect(
      run({ ...workspace, "apps/web/e2e/a.spec.ts": spec("app") }, "."),
    ).rejects.toThrow(/root of a workspace.*--cwd/);
  });
});
