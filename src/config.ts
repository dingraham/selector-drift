import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type { ConfiguredHelper } from "./link.js";
import type { Transform } from "./sym.js";

export interface Config {
  /**
   * Attributes your tests select on.
   * Default: data-test, data-testid, data-test-id, data-cy, data-qa.
   */
  attributes?: string[];
  /** Globs for test files. Default: detected from package.json. */
  tests?: string[];
  /** Globs for frontend source files. Default: detected from package.json. */
  source?: string[];
  /** Globs excluded from both tests and source. */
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
  /** Selectors to skip. `*` is a wildcard. */
  ignore?: string[];
  /** Attribute values or `*` patterns the app renders in ways the check can't see. */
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
  helpers: ConfiguredHelper[];
  transforms: Record<string, Transform>;
  ignore: string[];
  extraPatterns: string[];
  strict: boolean;
  unused: UnusedMode;
  detected: { tests: string; source: string };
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

const SCRIPT = "{ts,tsx,js,jsx,mjs,cjs}";

/** Files under source globs that are tests, stories or type declarations, not app code. */
const SOURCE_EXCLUDE = [
  `**/*.{spec,test,cy,e2e,stories,story}.${SCRIPT}`,
  "**/*.d.ts",
  "**/__tests__/**",
  "**/__mocks__/**",
];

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
]);

interface Preset {
  name: string;
  dependency: string[];
  globs: string[];
}

const EXTENSIONS = SCRIPT.slice(1, -1);
const inDirs = (dirs: string[], extensions: string) =>
  dirs.map((dir) => `${dir}/**/*.${extensions}`);

/**
 * Every preset whose dependency is installed contributes its globs, so a project with both
 * Cypress and Playwright, or both Vue and React, is covered without configuration.
 */
const TEST_PRESETS: Preset[] = [
  {
    name: "cypress",
    dependency: ["cypress"],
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
    globs: inDirs(["test", "tests", "e2e"], SCRIPT),
  },
  {
    name: "selenium",
    dependency: ["selenium-webdriver"],
    globs: inDirs(["test", "tests", "e2e"], SCRIPT),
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
    globs: inDirs(
      ["src", "app", "components", "pages", "layouts"],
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
    globs: inDirs(["src", "app", "components", "pages"], SCRIPT),
  },
  {
    name: "angular",
    dependency: ["@angular/core"],
    globs: [`src/**/*.{html,${EXTENSIONS}}`],
  },
];

const FALLBACK_TESTS = inDirs(["cypress", "e2e", "tests", "test"], SCRIPT);
const FALLBACK_SOURCE = [`src/**/*.{vue,html,${EXTENSIONS}}`];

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
];

/** What we can learn from playwright.config.* without running it. */
function readPlaywrightConfig(cwd: string): {
  testDir?: string;
  testIdAttribute?: string;
} {
  for (const extension of ["ts", "mts", "js", "mjs", "cjs"]) {
    let text: string;
    try {
      text = readFileSync(
        path.join(cwd, `playwright.config.${extension}`),
        "utf8",
      );
    } catch {
      continue;
    }
    const read = (key: string) =>
      new RegExp(`\\b${key}\\s*:\\s*(['"\`])([^'"\`\\n]+)\\1`).exec(text)?.[2];
    const testDir = read("testDir")?.replace(/^\.\//, "").replace(/\/$/, "");
    return {
      // A testDir of "." would make the whole repository a test directory
      testDir:
        testDir && testDir !== "." && !testDir.startsWith("..")
          ? testDir
          : undefined,
      testIdAttribute: read("testIdAttribute"),
    };
  }
  return {};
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
    presets.filter((preset) =>
      preset.dependency.some((name) => dependencies.has(name)),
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
  const playwrightConfig = playwright ? readPlaywrightConfig(cwd) : {};
  if (playwright && playwrightConfig.testDir) {
    testPresets[testPresets.indexOf(playwright)] = {
      ...playwright,
      globs: inDirs([playwrightConfig.testDir], SCRIPT),
    };
  }

  const attributes = config.attributes ?? [
    ...new Set([
      ...DEFAULT_ATTRIBUTES,
      // Playwright's `testIdAttribute` decides what getByTestId() selects on
      ...(playwrightConfig.testIdAttribute
        ? [playwrightConfig.testIdAttribute]
        : []),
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

  return {
    cwd,
    configFile,
    attributes,
    tests: config.tests ?? union(testPresets) ?? FALLBACK_TESTS,
    source: config.source ?? union(sourcePresets) ?? FALLBACK_SOURCE,
    exclude: config.exclude ?? [],
    sourceExclude: SOURCE_EXCLUDE,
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
    detected: {
      tests: config.tests ? "custom" : names(testPresets),
      source: config.source ? "custom" : names(sourcePresets),
    },
  };
}
