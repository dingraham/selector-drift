import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { sourceWithoutComments } from "./comments.js";
import { globBase } from "./files.js";
import { DEFAULT_LEVELS, type Level, type Levels } from "./kinds.js";
import type { ConfiguredHelper } from "./link.js";
import type { Transform } from "./sym.js";
import { workspaceLinks } from "./workspace.js";

export interface Config {
  /**
   * Attributes your tests select on.
   * Default: data-test, data-testid, data-test-id, data-cy, data-qa.
   *
   * List `"data-test-*"` to have attributes named after their element read too
   * (`<button data-test-save>`, selected by `[data-test-save]`). An Ember project has that
   * without asking.
   */
  attributes?: string[];
  /** Globs for test files. Default: detected from package.json. */
  tests?: string[];
  /** Globs for frontend source files. Default: detected from package.json. */
  source?: string[];
  /** Globs excluded from both tests anad source. */
  exclude?: string[];
  /**
   * Functions whose argument is an attribute value, e.g. `'el'` for `el('save-button')`.
   * `getByTestId` and the Testing Library queries are built in, and helpers that build a
   * `[data-test="..."]` selector or call another helper are detected automatically; list a
   * helper here only when it can't be detected. Use `{ name, arg }` when the value isn't the
   * first argument.
   */
  helpers?: (string | { name: string; arg?: number })[];
  /**
   * Functions your helpers pass values through before selecting, by name. The check applies
   * the same function, so `el(format('Save Button'))` is checked as `save-button`.
   */
  transforms?: Record<string, Transform>;
  /**
   * What else to check besides test attributes, and how hard: ids (`#save`), classes
   * (`.menu`), `name` attributes (`[name="email"]`) and text (`getByText('Sign in')`).
   * Each is `"error"` (a miss fails the check), `"warn"` (a miss is reported) or `"off"`.
   * Default: `{ id: "error", class: "error", name: "error", text: "warn" }`.
   */
  selectors?: Partial<Levels>;
  /**
   * Selectors to skip, written the way reports show them: `save-*`, `#app`, `.el-*`,
   * `[name="csrf"]`, `"Loading*"`. `*` is a wildcard.
   */
  ignore?: string[];
  /**
   * Values or `*` patterns the app renders in ways the check can't see, in the same
   * notation: `row-*`, `#portal-root`, `.fc-*`.
   */
  extraPatterns?: string[];
  /** Only accept values found on a test attribute; ignore other strings in source. */
  strict?: boolean;
  /**
   * What to do about test attributes in source that no test selects:
   * `"warn"` (default) counts them in the summary, `"error"` fails the check,
   * `"off"` doesn't look.
   */
  unused?: UnusedMode;
}

export type UnusedMode = "off" | "warn" | "error";

export interface ResolvedConfig {
  cwd: string;
  configFile: string | undefined;
  attributes: string[];
  tests: string[];
  source: string[];
  exclude: string[];
  sourceExclude: string[];
  /** Files under the test globs that are not tests: the app an addon is tried out in. */
  testExclude: string[];
  /** Attributes named after their element (`data-test-save`) are test attributes too. */
  shorthand: boolean;
  helpers: ConfiguredHelper[];
  transforms: Record<string, Transform>;
  ignore: string[];
  extraPatterns: string[];
  strict: boolean;
  unused: UnusedMode;
  selectors: Levels;
  /** Stylesheets beside the source files: they name the classes the app uses. */
  styles: string[];
  /** Files that hold text the app shows without being source: translations, fixtures. */
  textFiles: string[];
  /** Every package the project depends on directly. */
  dependencies: string[];
  detected: { tests: string; source: string };
  /** The project is the root of a workspace, and nothing says where its source is. */
  workspaceRoot: boolean;
}

/** Identity helper that gives config files type checking and autocomplete. */
export const defineConfig = (config: Config): Config => config;

export class ConfigError extends Error {}

const DEFAULT_ATTRIBUTES = [
  "data-test",
  "data-testid",
  "data-test-id",
  "data-cy",
  "data-qa",
];

/**
 * In `attributes`, asks for attributes named after their element: `<button data-test-save>`.
 * It is how Ember projects write them, so they need not ask.
 */
const SHORTHAND = "data-test-*";

const SCRIPT = "{ts,tsx,js,jsx,mjs,cjs}";

/** Files under source globs that are tests, stories or type declarations, not app code. */
const SOURCE_EXCLUDE = [
  `**/*.{spec,test,cy,e2e,stories,story}.${SCRIPT}`,
  "**/*.{stories,story}.{vue,svelte,mdx}",
  "**/*.d.ts",
  "**/__tests__/**",
  "**/__mocks__/**",
  // Python that is not the app: what changed a table, and what sets a test up
  "**/migrations/*.py",
  "**/conftest.py",
];

/**
 * What a package of the same workspace may hold markup in, whichever framework it is for, and
 * the folders of it that are its own tests.
 */
const WORKSPACE_SOURCE = `{vue,svelte,astro,html,hbs,gjs,gts,mdx,${SCRIPT.slice(1, -1)}}`;
const WORKSPACE_TESTS = "{cypress,e2e,playwright,test,tests}";

const CONFIG_FILES = [
  "selector-drift.config.mjs",
  "selector-drift.config.js",
  "selector-drift.config.cjs",
  "selector-drift.config.json",
];

const KNOWN_KEYS = new Set([
  "attributes",
  "tests",
  "source",
  "exclude",
  "helpers",
  "transforms",
  "ignore",
  "extraPatterns",
  "strict",
  "unused",
  "selectors",
]);

const LEVELS: Level[] = ["error", "warn", "off"];

const STYLE_EXTENSIONS = "{css,scss,sass,less,styl,pcss}";
/** Translations, content and fixtures: where text lives when it isn't in a component. */
const TEXT_EXTENSIONS =
  "{json,yml,yaml,po,properties,arb,ftl,md,mdx,html,htm,txt}";
/** Where translation files usually sit when they aren't under the source directory. */
const LOCALE_DIRS = [
  "locales",
  "locale",
  "i18n",
  "lang",
  "langs",
  "messages",
  "translations",
  "public/locales",
  "static/locales",
  "config/locales",
  "resources/lang",
];

/** The same directories as `globs`, for files with other extensions. */
const beside = (globs: string[], extensions: string) =>
  [...new Set(globs.map(globBase))].map(
    (base) => `${base ? `${base}/` : ""}**/*.${extensions}`,
  );

// The built-in globs that name a directory. Some of the fallback ones take in one kind of
// file from anywhere in the project (every `.py`), and what lies beside those is the whole
// project: its README, its lock files, its coverage report. None of that is the app's. Globs
// of your own are taken as they are.
const named = (globs: string[], own: boolean) =>
  own ? globs : globs.filter((glob) => !glob.startsWith("**/"));

interface Preset {
  name: string;
  /** Any one of these being installed selects the preset... */
  dependency: string[];
  /** ...as long as all of these are too. */
  requires?: string[];
  globs: string[];
  /** Files those globs take in that are not what the preset is for. */
  exclude?: string[];
}

const EXTENSIONS = SCRIPT.slice(1, -1);
const inDirs = (dirs: string[], extensions: string) =>
  dirs.map((dir) => `${dir}/**/*.${extensions}`);

/**
 * Every preset whose dependency is installed contributes its globs, so a project with both
 * Cypress and Playwright, or both Vue and React, is covered without configuration.
 */
/** Where component and unit tests live: beside the source, or in a folder of their own. */
const COMPONENT_TESTS = [
  `src/**/*.{test,spec}.${SCRIPT}`,
  `src/**/__tests__/**/*.${SCRIPT}`,
  ...inDirs(["test", "tests", "__tests__"], SCRIPT),
];

const TEST_PRESETS: Preset[] = [
  {
    name: "cypress",
    dependency: ["cypress"],
    // `specPattern` from cypress.config is added to these
    globs: [`cypress/**/*.${SCRIPT}`, `src/**/*.cy.${SCRIPT}`],
  },
  {
    name: "playwright",
    dependency: ["@playwright/test", "playwright"],
    // Replaced by `testDir` from playwright.config when it names a directory
    globs: inDirs(["tests", "e2e", "playwright"], SCRIPT),
  },
  {
    name: "webdriverio",
    dependency: ["webdriverio", "@wdio/cli"],
    // `features` is where the Cucumber setup puts its steps and page objects
    globs: inDirs(["test", "tests", "e2e", "features"], SCRIPT),
  },
  {
    name: "selenium",
    dependency: ["selenium-webdriver"],
    globs: inDirs(["test", "tests", "e2e"], SCRIPT),
  },
  {
    name: "puppeteer",
    dependency: ["puppeteer", "puppeteer-core", "jest-puppeteer"],
    globs: inDirs(["test", "tests", "e2e", "__tests__"], SCRIPT),
  },
  {
    name: "testcafe",
    dependency: ["testcafe"],
    globs: inDirs(["test", "tests", "e2e", "testcafe"], SCRIPT),
  },
  {
    name: "nightwatch",
    dependency: ["nightwatch"],
    globs: inDirs(["test", "tests", "e2e", "nightwatch"], SCRIPT),
  },
  {
    name: "testing-library",
    dependency: [
      "@testing-library/dom",
      "@testing-library/react",
      "@testing-library/vue",
      "@testing-library/angular",
      "@testing-library/svelte",
      "@testing-library/preact",
      "@testing-library/user-event",
      "@testing-library/jest-dom",
      "@solidjs/testing-library",
      "@noma.to/qwik-testing-library",
    ],
    globs: COMPONENT_TESTS,
  },
  {
    name: "vue-test-utils",
    dependency: ["@vue/test-utils"],
    globs: COMPONENT_TESTS,
  },
  {
    name: "vitest-browser",
    dependency: [
      "@vitest/browser",
      "@vitest/browser-playwright",
      "@vitest/browser-webdriverio",
      "vitest-browser-react",
      "vitest-browser-vue",
      "vitest-browser-svelte",
    ],
    globs: COMPONENT_TESTS,
  },
  {
    // Ember's own tests: @ember/test-helpers and qunit-dom, in scripts or template-tag files
    name: "ember-qunit",
    dependency: ["ember-qunit", "ember-mocha", "@ember/test-helpers"],
    globs: [`tests/**/*.{gjs,gts,${EXTENSIONS}}`],
    // The app an addon's acceptance tests run against is source, not tests
    exclude: ["tests/dummy/**"],
  },
  {
    name: "detox",
    dependency: ["detox"],
    globs: inDirs(["e2e"], SCRIPT),
  },
  {
    // The specs `ng test` runs, which query the DOM through By.css() and querySelector()
    name: "angular-testbed",
    dependency: [
      "karma",
      "jasmine-core",
      "@angular/build",
      "@angular-devkit/build-angular",
    ],
    requires: ["@angular/core"],
    globs: ["src/**/*.spec.ts"],
  },
];

const SOURCE_PRESETS: Preset[] = [
  {
    name: "vue",
    dependency: ["vue"],
    globs: [`src/**/*.{vue,${EXTENSIONS}}`],
  },
  {
    name: "nuxt",
    dependency: ["nuxt"],
    // Composables and utils render nothing, but hold the ids components are given
    globs: inDirs(
      ["src", "app", "components", "pages", "layouts", "composables", "utils"],
      `{vue,${EXTENSIONS}}`,
    ),
  },
  {
    name: "react",
    dependency: ["react", "preact"],
    globs: [`src/**/*.${SCRIPT}`],
  },
  {
    name: "next",
    dependency: ["next"],
    // Without a `src` directory, components are as often kept in `ui`, `features` or `lib`
    globs: inDirs(
      ["src", "app", "components", "pages", "ui", "features", "lib"],
      SCRIPT,
    ),
  },
  {
    name: "angular",
    dependency: ["@angular/core"],
    globs: [`src/**/*.{html,${EXTENSIONS}}`],
  },
  {
    name: "svelte",
    dependency: ["svelte", "@sveltejs/kit"],
    globs: [`src/**/*.{svelte,html,${EXTENSIONS}}`],
  },
  {
    name: "solid",
    dependency: ["solid-js"],
    globs: [`src/**/*.${SCRIPT}`],
  },
  {
    name: "astro",
    dependency: ["astro"],
    globs: [`src/**/*.{astro,vue,svelte,html,mdx,${EXTENSIONS}}`],
  },
  {
    name: "qwik",
    dependency: ["@builder.io/qwik", "@qwik.dev/core"],
    globs: [`src/**/*.{mdx,${EXTENSIONS}}`],
  },
  {
    name: "lit",
    dependency: ["lit", "lit-element", "lit-html"],
    globs: [`src/**/*.{html,${EXTENSIONS}}`],
  },
  {
    // React Router's framework mode, and Remix before it, keep the app in `app/`
    name: "react-router",
    dependency: ["@react-router/dev", "@remix-run/react"],
    globs: inDirs(["app", "src"], SCRIPT),
  },
  {
    // Views carry a `testID`, which is read as a test attribute
    name: "react-native",
    dependency: ["react-native", "expo"],
    globs: [
      ...inDirs(["src", "app", "components", "screens"], SCRIPT),
      `App.${SCRIPT}`,
    ],
  },
  {
    name: "ember",
    dependency: ["ember-source"],
    // An addon keeps its components in `addon`, and the app its tests visit in `tests/dummy`
    globs: inDirs(
      ["app", "addon", "tests/dummy/app"],
      `{hbs,gjs,gts,html,${EXTENSIONS}}`,
    ),
  },
];

/**
 * Where to look when `package.json` names no framework we know, which is also the case for a
 * project that isn't JavaScript at all.
 */
const FALLBACK_TESTS = [
  ...inDirs(["cypress", "e2e", "tests", "test"], SCRIPT),
  // Suites in other languages: pytest, JUnit, NUnit, RSpec, Cucumber
  ...inDirs(["e2e", "tests", "test", "spec", "features"], "{py,java,kt,cs,rb}"),
  "src/test/**/*.{java,kt,groovy,scala}",
  // Python keeps its tests beside what they test: a Django app has a `tests.py` or a
  // `tests/` of its own
  "**/tests/**/*.py",
  "**/{tests,test_*,*_test}.py",
];
const FALLBACK_SOURCE = [
  `src/**/*.{vue,svelte,astro,html,htm,hbs,ejs,pug,jsp,${EXTENSIONS}}`,
  // Pages rendered on the server: Django and Flask, Rails, Laravel, ASP.NET. A Django app
  // and a Flask blueprint each have a `templates/` of their own
  "**/templates/**/*.{html,htm,jinja,jinja2,j2,twig}",
  "app/views/**/*.{erb,haml,slim,html}",
  "resources/views/**/*.{php,html,twig}",
  "Views/**/*.{cshtml,razor}",
  "Pages/**/*.{cshtml,razor}",
  "Components/**/*.razor",
  // Where the fields of a form rendered whole are declared: Django and WTForms, Symfony
  "**/*.py",
  "src/**/*.php",
];

/**
 * Query functions whose first argument is a test-id value: Playwright's `getByTestId` (in
 * each of its language bindings) and the Testing Library family. Always recognised.
 */
const BUILTIN_HELPERS = [
  // Playwright for Python and .NET
  "get_by_test_id",
  "GetByTestId",
  "getByTestId",
  "getAllByTestId",
  "queryByTestId",
  "queryAllByTestId",
  "findByTestId",
  "findAllByTestId",
  // jest-dom
  "toContainAnyByTestId",
  "toContainOneByTestId",
];

/** The text of `<name>.config.<ext>` in the project root, whichever extension it has. */
function readToolConfig(cwd: string, name: string): string | undefined {
  for (const extension of ["ts", "mts", "cts", "js", "mjs", "cjs"]) {
    try {
      return readFileSync(path.join(cwd, `${name}.${extension}`), "utf8");
    } catch {
      // Not this extension
    }
  }
  return undefined;
}

const readKey = (text: string, key: string) =>
  new RegExp(`\\b${key}\\s*:\\s*(['"\`])([^'"\`\\n]+)\\1`).exec(text)?.[2];

/**
 * `testIdAttribute` as Playwright and Vitest's browser mode configure it. Playwright takes
 * several, separated by commas.
 */
const readTestIdAttributes = (text: string | undefined) =>
  ((text && readKey(text, "testIdAttribute")) || "")
    .split(",")
    .map((name) => name.trim())
    .filter((name) => /^[\w:-]+$/.test(name));

const TEST_DIR = /\btestDir\s*:\s*(['"`])([^'"`\n]+)\1/g;

/** What we can learn from playwright.config.* without running it. */
function readPlaywrightConfig(cwd: string): {
  testDirs: string[];
  testIdAttributes: string[];
} {
  const raw = readToolConfig(cwd, "playwright.config");
  if (raw === undefined) return { testDirs: [], testIdAttributes: [] };
  const text = sourceWithoutComments(raw, "playwright.config.ts");
  // Each of `projects` may keep its tests in a directory of its own
  const testDirs = new Set<string>();
  for (const match of text.matchAll(TEST_DIR)) {
    const testDir = match[2]!.replace(/^\.\//, "").replace(/\/$/, "");
    // A testDir of "." would make the whole repository a test directory
    if (testDir && testDir !== "." && !testDir.startsWith("..")) {
      testDirs.add(testDir);
    }
  }
  return {
    testDirs: [...testDirs],
    testIdAttributes: readTestIdAttributes(text),
  };
}

/** The `specPattern` globs of cypress.config.*, for projects that keep specs elsewhere. */
function readCypressSpecPatterns(cwd: string): string[] {
  const text = readToolConfig(cwd, "cypress.config");
  if (text === undefined) return [];
  const globs: string[] = [];
  for (const match of text.matchAll(
    /\bspecPattern\s*:\s*(\[[^\]]*\]|(['"`])[^'"`\n]+\2)/g,
  )) {
    for (const quoted of match[1]!.matchAll(/(['"`])([^'"`\n]+)\1/g)) {
      const glob = quoted[2]!.replace(/^\.\//, "");
      if (!glob.startsWith("..") && !glob.includes("${")) globs.push(glob);
    }
  }
  return globs;
}

/** Where setup files sit when no config names them. */
const SETUP_DIRS = [
  "",
  "src",
  "test",
  "tests",
  "e2e",
  "src/test",
  "config",
  "playwright",
  // Everything in Cypress's support folder is loaded before the specs
  "cypress/support",
];
const SETUP_FILE = /setup|conftest/i;
const SETUP_KEYS =
  /\b(?:setupFilesAfterEnv|setupFiles|globalSetup)['"]?\s*:\s*(\[[^\]]*\]|(['"`])[^'"`\n]+\2)/g;
/**
 * Testing Library's `configure({ testIdAttribute: 'data-x' })`, and the call Playwright's
 * library API has for the same thing, in JavaScript and in Python.
 */
const DECLARED_ATTRIBUTE =
  /\btestIdAttribute\s*:\s*(['"`])([\w:-]+)\1|\b(?:setTestIdAttribute|set_test_id_attribute)\(\s*(['"`])([\w:-]+)\3/g;

/**
 * Test-id attributes that are set by a call instead of in a config file. The call lives in a
 * setup file, which is found through the Jest or Vitest config, or by its name.
 */
function readSetupAttributes(
  cwd: string,
  configs: (string | undefined)[],
): string[] {
  const files = new Set<string>();
  for (const text of configs) {
    if (!text?.includes("etup")) continue;
    for (const match of text.matchAll(SETUP_KEYS)) {
      for (const quoted of match[1]!.matchAll(/(['"`])([^'"`\n]+)\1/g)) {
        const file = path.resolve(cwd, quoted[2]!.replace(/^<rootDir>\/?/, ""));
        // A module path may leave the extension out
        for (const extension of ["", ".ts", ".js", ".tsx", ".jsx", ".mjs"]) {
          files.add(file + extension);
        }
      }
    }
  }
  for (const dir of SETUP_DIRS) {
    let names: string[];
    try {
      names = readdirSync(path.join(cwd, dir));
    } catch {
      continue;
    }
    for (const name of names) {
      if (
        /\.(?:[cm]?[jt]sx?|py)$/.test(name) &&
        (dir === "cypress/support" || SETUP_FILE.test(name))
      ) {
        files.add(path.join(cwd, dir, name));
      }
    }
  }
  const attributes: string[] = [];
  for (const file of files) {
    let text: string;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    if (!/testIdAttribute|test_id_attribute/i.test(text)) continue;
    for (const match of text.matchAll(DECLARED_ATTRIBUTE)) {
      attributes.push(match[2] ?? match[4]!);
    }
  }
  return attributes;
}

function readPackage(cwd: string): Record<string, unknown> | undefined {
  try {
    return JSON.parse(readFileSync(path.join(cwd, "package.json"), "utf8"));
  } catch {
    return undefined;
  }
}

async function readConfigFile(file: string): Promise<Config> {
  try {
    if (file.endsWith(".json")) return JSON.parse(readFileSync(file, "utf8"));
    const loaded = await import(pathToFileURL(file).href);
    return loaded.default ?? loaded;
  } catch (error) {
    throw new ConfigError(
      `Could not load ${file}: ${(error as Error).message}`,
    );
  }
}

export async function loadConfig(
  cwd: string,
  explicitFile?: string,
  overrides: Config = {},
): Promise<ResolvedConfig> {
  const pkg = readPackage(cwd);
  let configFile: string | undefined;
  let fileConfig: Config = {};

  if (explicitFile) {
    configFile = path.resolve(cwd, explicitFile);
    if (!existsSync(configFile))
      throw new ConfigError(`Config file not found: ${configFile}`);
    fileConfig = await readConfigFile(configFile);
  } else {
    const found = CONFIG_FILES.map((name) => path.join(cwd, name)).find(
      (file) => existsSync(file),
    );
    if (found) {
      configFile = found;
      fileConfig = await readConfigFile(found);
    } else if (
      pkg &&
      typeof pkg["selector-drift"] === "object" &&
      pkg["selector-drift"]
    ) {
      configFile = path.join(cwd, "package.json");
      fileConfig = pkg["selector-drift"] as Config;
    }
  }

  for (const key of Object.keys(fileConfig)) {
    if (!KNOWN_KEYS.has(key)) {
      throw new ConfigError(
        `Unknown option "${key}" in ${configFile}. Known options: ${[...KNOWN_KEYS].join(", ")}.`,
      );
    }
  }

  const config: Config = { ...fileConfig };
  for (const [key, value] of Object.entries(overrides)) {
    if (value !== undefined) (config as Record<string, unknown>)[key] = value;
  }

  const dependencies = new Set(
    pkg
      ? ["dependencies", "devDependencies", "peerDependencies"].flatMap(
          (field) =>
            Object.keys(
              (pkg[field] as Record<string, string> | undefined) ?? {},
            ),
        )
      : [],
  );
  const detect = (presets: Preset[]) =>
    presets.filter(
      (preset) =>
        preset.dependency.some((name) => dependencies.has(name)) &&
        (preset.requires ?? []).every((name) => dependencies.has(name)),
    );
  const testPresets = detect(TEST_PRESETS);
  const sourcePresets = detect(SOURCE_PRESETS);
  const union = (presets: Preset[]) =>
    presets.length
      ? [...new Set(presets.flatMap((preset) => preset.globs))]
      : undefined;
  const names = (presets: Preset[]) =>
    presets.map((preset) => preset.name).join(" + ") || "default";

  const playwright = testPresets.find((preset) => preset.name === "playwright");
  const playwrightConfig = playwright
    ? readPlaywrightConfig(cwd)
    : { testDirs: [], testIdAttributes: [] };
  if (playwright && playwrightConfig.testDirs.length) {
    testPresets[testPresets.indexOf(playwright)] = {
      ...playwright,
      globs: inDirs(playwrightConfig.testDirs, SCRIPT),
    };
  }
  const cypress = testPresets.find((preset) => preset.name === "cypress");
  if (cypress && !config.tests) {
    testPresets[testPresets.indexOf(cypress)] = {
      ...cypress,
      globs: [...cypress.globs, ...readCypressSpecPatterns(cwd)],
    };
  }
  // Vitest's browser mode has the same setting, under `browser.locators`
  const vitestAttributes = testPresets.some(
    (preset) => preset.name === "vitest-browser",
  )
    ? readTestIdAttributes(
        readToolConfig(cwd, "vitest.config") ??
          readToolConfig(cwd, "vite.config"),
      )
    : [];

  const runsJavaScript = [...dependencies].some((name) =>
    /^(?:jest|vitest|cypress|playwright|@playwright\/test)$|^@testing-library\//.test(
      name,
    ),
  );
  // Not an attribute but a way of naming them: see `shorthand`
  const listed = config.attributes?.filter((name) => name !== SHORTHAND);
  const attributes = (listed?.length ? listed : undefined) ?? [
    ...new Set([
      ...DEFAULT_ATTRIBUTES,
      // `testIdAttribute` decides what getByTestId() selects on
      ...playwrightConfig.testIdAttributes,
      ...vitestAttributes,
      ...readSetupAttributes(
        cwd,
        runsJavaScript
          ? [
              readToolConfig(cwd, "jest.config"),
              readToolConfig(cwd, "vitest.config"),
              readToolConfig(cwd, "vite.config"),
              readToolConfig(cwd, "playwright.config"),
              pkg?.jest ? JSON.stringify(pkg.jest) : undefined,
            ]
          : [],
      ),
    ]),
  ];
  if (
    !attributes.length ||
    attributes.some((attr) => !/^[\w:-]+$/.test(attr))
  ) {
    throw new ConfigError(
      '"attributes" must be a non-empty list of attribute names.',
    );
  }

  const unused = config.unused ?? "warn";
  if (!["off", "warn", "error"].includes(unused)) {
    throw new ConfigError('"unused" must be "off", "warn" or "error".');
  }

  const selectors: Levels = { ...DEFAULT_LEVELS };
  if (config.selectors !== undefined) {
    if (typeof config.selectors !== "object" || config.selectors === null) {
      throw new ConfigError(
        '"selectors" must be an object such as { class: "off", text: "error" }.',
      );
    }
    for (const [kind, level] of Object.entries(config.selectors)) {
      if (!Object.hasOwn(DEFAULT_LEVELS, kind)) {
        throw new ConfigError(
          `Unknown selector kind "${kind}" in "selectors". Known kinds: ${Object.keys(DEFAULT_LEVELS).join(", ")}.`,
        );
      }
      if (!LEVELS.includes(level)) {
        throw new ConfigError(
          `"selectors.${kind}" must be "error", "warn" or "off".`,
        );
      }
      selectors[kind as keyof Levels] = level;
    }
  }

  // Components kept in another package of the workspace are the app's source as well
  const workspace = config.source
    ? { isRoot: false, dirs: [] }
    : workspaceLinks(cwd, pkg);
  const tests = config.tests ?? union(testPresets) ?? FALLBACK_TESTS;
  const source = config.source ?? [
    ...(union(sourcePresets) ?? FALLBACK_SOURCE),
    ...workspace.dirs.map((dir) => `${dir}/**/*.${WORKSPACE_SOURCE}`),
  ];

  return {
    cwd,
    configFile,
    attributes,
    tests,
    source,
    exclude: config.exclude ?? [],
    sourceExclude: [
      ...SOURCE_EXCLUDE,
      ...workspace.dirs.map((dir) => `${dir}/${WORKSPACE_TESTS}/**`),
    ],
    // Globs of your own say exactly which files are tests
    testExclude: config.tests
      ? []
      : testPresets.flatMap((preset) => preset.exclude ?? []),
    shorthand:
      (config.attributes?.includes(SHORTHAND) ?? false) ||
      [...testPresets, ...sourcePresets].some((preset) =>
        preset.name.startsWith("ember"),
      ),
    helpers: [
      ...BUILTIN_HELPERS.map((name) => ({ name, arg: 0 })),
      // Listed after the built-ins so a user entry with the same name wins
      ...(config.helpers ?? []).map((helper) =>
        typeof helper === "string"
          ? { name: helper.split(".").pop()!, arg: 0 }
          : { name: helper.name.split(".").pop()!, arg: helper.arg ?? 0 },
      ),
    ],
    transforms: config.transforms ?? {},
    ignore: config.ignore ?? [],
    extraPatterns: config.extraPatterns ?? [],
    strict: config.strict ?? false,
    unused,
    selectors,
    styles: beside(named(source, !!config.source), STYLE_EXTENSIONS),
    textFiles: [
      ...beside(named(source, !!config.source), TEXT_EXTENSIONS),
      // Fixtures a test feeds to the app are where the text it then looks for comes from
      ...beside(named(tests, !!config.tests), "json"),
      ...LOCALE_DIRS.map(
        (dir) => `${dir}/**/*.{json,yml,yaml,js,ts,po,properties,arb,ftl}`,
      ),
    ],
    dependencies: [...dependencies],
    detected: {
      tests: config.tests ? "custom" : names(testPresets),
      source: config.source
        ? "custom"
        : names(sourcePresets) +
          (workspace.dirs.length
            ? ` + ${workspace.dirs.length} workspace ${workspace.dirs.length === 1 ? "package" : "packages"}`
            : ""),
    },
    workspaceRoot: workspace.isRoot,
  };
}
