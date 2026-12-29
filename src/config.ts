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
   * Helpers that build a `[data-test="..."]` selector themselves are detected automatically;
   * list a helper here only when it can't be detected. Use `{ name, arg }` when the value
   * isn't the first argument.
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
}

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
  "selector-check.config.mjs",
  "selector-check.config.js",
  "selector-check.config.cjs",
  "selector-check.config.json",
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
]);

interface Preset {
  name: string;
  dependency: string[];
  globs: string[];
}

const TEST_PRESETS: Preset[] = [
  {
    name: "cypress",
    dependency: ["cypress"],
    globs: [`cypress/**/*.${SCRIPT}`, `src/**/*.cy.${SCRIPT}`],
  },
];

const SOURCE_PRESETS: Preset[] = [
  {
    name: "vue",
    dependency: ["vue", "nuxt"],
    globs: [`src/**/*.{vue,${SCRIPT.slice(1, -1)}}`],
  },
];

const FALLBACK_TESTS = [`{cypress,e2e,tests,test}/**/*.${SCRIPT}`];
const FALLBACK_SOURCE = [`src/**/*.{vue,html,${SCRIPT.slice(1, -1)}}`];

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
      typeof pkg["selector-check"] === "object" &&
      pkg["selector-check"]
    ) {
      configFile = path.join(cwd, "package.json");
      fileConfig = pkg["selector-check"] as Config;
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
    presets.find((preset) =>
      preset.dependency.some((name) => dependencies.has(name)),
    );
  const testPreset = detect(TEST_PRESETS);
  const sourcePreset = detect(SOURCE_PRESETS);

  const attributes = config.attributes ?? DEFAULT_ATTRIBUTES;
  if (
    !attributes.length ||
    attributes.some((attr) => !/^[\w:-]+$/.test(attr))
  ) {
    throw new ConfigError(
      '"attributes" must be a non-empty list of attribute names.',
    );
  }

  return {
    cwd,
    configFile,
    attributes,
    tests: config.tests ?? testPreset?.globs ?? FALLBACK_TESTS,
    source: config.source ?? sourcePreset?.globs ?? FALLBACK_SOURCE,
    exclude: config.exclude ?? [],
    sourceExclude: SOURCE_EXCLUDE,
    helpers: (config.helpers ?? []).map((helper) =>
      typeof helper === "string"
        ? { name: helper.split(".").pop()!, arg: 0 }
        : { name: helper.name.split(".").pop()!, arg: helper.arg ?? 0 },
    ),
    transforms: config.transforms ?? {},
    ignore: config.ignore ?? [],
    extraPatterns: config.extraPatterns ?? [],
    strict: config.strict ?? false,
    detected: {
      tests: config.tests ? "custom" : (testPreset?.name ?? "default"),
      source: config.source ? "custom" : (sourcePreset?.name ?? "default"),
    },
  };
}
