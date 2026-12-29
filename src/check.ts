import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { Cache } from "./cache.js";
import {
  ConfigError,
  loadConfig,
  type Config,
  type ResolvedConfig,
  type UnusedMode,
} from "./config.js";
import { cssMatchers } from "./css.js";
import {
  extractSource,
  sourceMatchers,
  type EvaluatorFactory,
  type SourceFacts,
} from "./extract-source.js";
import {
  analyze,
  extractCalls,
  lowerExpression,
  prepare,
  type Parsed,
  type TestFacts,
} from "./extract-tests.js";
import { analyzeText, textMatchers } from "./extract-text.js";
import { listFiles, matcher, type FileEntry } from "./files.js";
import { UseResolver } from "./link.js";
import { Corpus, type Tier, type UnusedAttribute } from "./match.js";
import {
  DYN,
  Linker,
  WILD,
  alt,
  display,
  isPureWildcard,
  type Sym,
} from "./sym.js";

export interface CheckOptions extends Config {
  /** Project root. Default: process.cwd(). */
  cwd?: string;
  /** Path to a config file, relative to cwd. */
  config?: string;
  /** Reuse per-file results between runs. Default: true. */
  cache?: boolean;
  /** Give up (without failing) after this many milliseconds. */
  maxTime?: number;
}

export interface UseSite {
  file: string;
  line: number;
  column: number;
  /** The source text of the use, e.g. `el('save-button')`. */
  code: string;
}

export interface Finding extends UseSite {
  /** The attribute value the test asks for; `*` marks parts that are only known at runtime. */
  selector: string;
  suggestion?: { value: string; file: string; line: number };
}

export interface CheckResult {
  ok: boolean;
  missing: Finding[];
  /** Use sites whose selector is entirely dynamic, so nothing could be checked. */
  skipped: UseSite[];
  /** Attribute patterns in source that are too dynamic to match against, e.g. `*-*`. */
  vacuousPatterns: string[];
  /** Test attributes in source that no test selects. Empty when `unused` is "off". */
  unused: UnusedAttribute[];
  /** Whether unused attributes fail the check ("error"), are reported ("warn"), or neither. */
  unusedMode: UnusedMode;
  stats: {
    testFiles: number;
    sourceFiles: number;
    /** Selector use sites found in tests. */
    uses: number;
    /** Distinct selectors checked. */
    selectors: number;
    matched: Record<Tier, number>;
    missing: number;
    skipped: number;
    ignored: number;
    unused: number;
    cacheHits: number;
    cacheMisses: number;
    ms: number;
  };
  detected: { tests: string; source: string };
  configFile: string | undefined;
}

/** Thrown when `maxTime` runs out. The CLI treats this as "skipped", not as a failure. */
export class TimeBudgetError extends Error {
  constructor(readonly budget: number) {
    super(`selector-check exceeded its time budget of ${budget}ms`);
  }
}

const require = createRequire(import.meta.url);
export const VERSION: string = require("../package.json").version;

interface Parser {
  parseSync(
    filename: string,
    text: string,
    options?: Record<string, unknown>,
  ): { program: unknown };
}

const isScript = (file: string) => /\.[cm]?[jt]sx?$/.test(file);

const languageOf = (file: string) =>
  /\.[cm]?ts$/.test(file) ? "ts" : file.endsWith(".tsx") ? "tsx" : "jsx";

const globToSelectorRegex = (glob: string) =>
  new RegExp(
    `^${glob
      .split("*")
      .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
      .join(".*")}$`,
  );

export async function check(options: CheckOptions = {}): Promise<CheckResult> {
  const started = performance.now();
  const {
    cwd: cwdOption,
    config: configFile,
    cache: useCache = true,
    maxTime,
    ...overrides
  } = options;
  const cwd = path.resolve(cwdOption ?? process.cwd());
  const config = await loadConfig(cwd, configFile, overrides);

  const tick = () => {
    if (maxTime !== undefined && performance.now() - started > maxTime) {
      throw new TimeBudgetError(maxTime);
    }
  };

  const { testEntries, sourceEntries } = findFiles(config);
  const cache = Cache.open(
    cwd,
    VERSION,
    // Text-extracted files bake configured helpers into their facts
    [
      ...config.attributes,
      "|",
      ...config.helpers.map((h) => `${h.name}:${h.arg}`),
    ],
    useCache,
  );

  let parser: Parser | undefined;
  const parse = async (entry: FileEntry): Promise<Parsed> => {
    parser ??= (await import("oxc-parser")) as unknown as Parser;
    const text = readFileSync(entry.abs, "utf8");
    const { program } = parser.parseSync(entry.rel, text, {
      lang: languageOf(entry.rel),
    });
    return prepare(program, text);
  };

  // --- Tests, phase A: per-file facts -------------------------------------
  const css = cssMatchers(config.attributes);
  const text = textMatchers(config.attributes, config.helpers);
  const facts = new Map<string, TestFacts>();
  const parsed = new Map<string, Parsed>();
  for (const entry of testEntries) {
    tick();
    let fileFacts = cache.getTest(entry);
    if (!fileFacts) {
      if (isScript(entry.rel)) {
        const file = await parse(entry);
        parsed.set(entry.rel, file);
        fileFacts = analyze(file, css);
      } else {
        // Java, Python, C# and friends: read selectors straight from the text
        fileFacts = analyzeText(readFileSync(entry.abs, "utf8"), text);
      }
      cache.setTest(entry, fileFacts);
    }
    facts.set(entry.rel, fileFacts);
  }

  // --- Tests, phase B: calls to helpers, until no new helpers turn up -------
  let resolver = new UseResolver(facts, css, config.helpers, config.transforms);
  for (let round = 0; round < 10; round++) {
    const names = resolver.helperNames();
    let foundHelpers = false;
    for (const entry of testEntries) {
      const fileFacts = facts.get(entry.rel)!;
      const scanned = new Set(fileFacts.scanned);
      const wanted = fileFacts.callees.filter(
        (name) => names.has(name) && !scanned.has(name),
      );
      if (!wanted.length) continue;
      tick();
      let file = parsed.get(entry.rel);
      if (!file) {
        file = await parse(entry);
        parsed.set(entry.rel, file);
      }
      const found = extractCalls(file, new Set(wanted));
      fileFacts.calls.push(...found.calls);
      fileFacts.wdefs.push(...found.wdefs);
      fileFacts.scanned.push(...wanted);
      cache.touch();
      if (found.wdefs.length) foundHelpers = true;
    }
    if (!foundHelpers) break;
    resolver = new UseResolver(facts, css, config.helpers, config.transforms);
  }
  parsed.clear();

  // --- Source: what can the app render? ------------------------------------
  const corpus = new Corpus(config.strict);
  const matchers = sourceMatchers(config.attributes);
  // Parsing is the expensive part, so lowered expressions are shared across files;
  // evaluation is per file because it depends on that file's constants.
  const lowered = new Map<string, Sym>();
  let sourceParser: Parser | undefined;
  const lowerSource = (expression: string): Sym => {
    let sym = lowered.get(expression);
    if (sym === undefined) {
      try {
        const { program } = sourceParser!.parseSync(
          "expression.tsx",
          `(${expression})`,
          { lang: "tsx" },
        );
        sym = lowerExpression(program);
      } catch {
        sym = DYN;
      }
      lowered.set(expression, sym);
    }
    return sym;
  };
  const makeEvaluator: EvaluatorFactory = (constants) => {
    const decls: Record<string, Sym> = {};
    for (const [name, values] of Object.entries(constants)) {
      decls[name] = alt(values);
    }
    const linker = new Linker(
      new Map([["", { imports: {}, stars: [], decls }]]),
    );
    return (expression) =>
      linker.strings(lowerSource(expression), { file: "", env: null });
  };
  for (const entry of sourceEntries) {
    let fileFacts: SourceFacts | undefined = cache.getSource(entry);
    if (!fileFacts) {
      tick();
      sourceParser ??= parser ??=
        (await import("oxc-parser")) as unknown as Parser;
      fileFacts = extractSource(
        readFileSync(entry.abs, "utf8"),
        matchers,
        makeEvaluator,
        /\.[cm]?[jt]s$/.test(entry.rel),
      );
      cache.setSource(entry, fileFacts);
    }
    corpus.add(entry.rel, fileFacts);
  }
  for (const pattern of config.extraPatterns)
    corpus.addDeclared(pattern.replaceAll("*", WILD));

  // --- Match ----------------------------------------------------------------
  const ignored = config.ignore.map(globToSelectorRegex);
  const matched: Record<Tier, number> = { exact: 0, pattern: 0, loose: 0 };
  const missing: Finding[] = [];
  const skipped: UseSite[] = [];
  const distinct = new Set<string>();
  // Everything tests ask for, whether or not it was found: the input to the unused check
  const askedLiterals = new Set<string>();
  const askedWildcards = new Set<string>();
  let uses = 0;
  let ignoredCount = 0;

  for (const [file, fileFacts] of facts) {
    for (const use of [...fileFacts.uses, ...fileFacts.calls]) {
      const values = resolver.resolve(use.b, file);
      if (!values) continue; // a call that shares a helper's name but isn't one
      uses++;
      const site: UseSite = { file, line: use.l, column: use.c, code: use.t };
      const checkable = values.filter((value) => !isPureWildcard(value));
      if (!checkable.length) {
        skipped.push(site);
        continue;
      }
      for (const value of checkable) {
        (value.includes(WILD) ? askedWildcards : askedLiterals).add(value);
        const shown = display(value);
        if (ignored.some((regex) => regex.test(shown))) {
          ignoredCount++;
          continue;
        }
        distinct.add(value);
        const tier = corpus.match(value);
        if (tier) {
          matched[tier]++;
          continue;
        }
        const suggestion = corpus.suggest(value);
        missing.push({
          ...site,
          selector: shown,
          ...(suggestion && {
            suggestion: { value: suggestion.value, ...suggestion.location },
          }),
        });
      }
    }
  }

  const unused =
    config.unused === "off"
      ? []
      : corpus
          .unused(askedLiterals, askedWildcards)
          .map((attribute) => ({
            ...attribute,
            value: display(attribute.value),
          }))
          .filter(
            (attribute) =>
              !ignored.some((regex) => regex.test(attribute.value)),
          );

  cache.save();
  const byPosition = (a: UseSite, b: UseSite) =>
    a.file === b.file
      ? a.line - b.line || a.column - b.column
      : a.file < b.file
        ? -1
        : 1;

  return {
    ok:
      missing.length === 0 && !(config.unused === "error" && unused.length > 0),
    missing: missing.sort(byPosition),
    skipped: skipped.sort(byPosition),
    vacuousPatterns: [...corpus.vacuous].map(display).sort(),
    unused,
    unusedMode: config.unused,
    stats: {
      testFiles: testEntries.length,
      sourceFiles: sourceEntries.length,
      uses,
      selectors: distinct.size,
      matched,
      missing: missing.length,
      skipped: skipped.length,
      ignored: ignoredCount,
      unused: unused.length,
      cacheHits: cache.hits,
      cacheMisses: cache.misses,
      ms: Math.round(performance.now() - started),
    },
    detected: config.detected,
    configFile: config.configFile,
  };
}

function findFiles(config: ResolvedConfig) {
  const isTest = matcher(config.tests);
  const isSource = matcher(config.source);
  const isSourceExcluded = matcher(config.sourceExclude);
  const testEntries: FileEntry[] = [];
  const sourceEntries: FileEntry[] = [];
  for (const entry of listFiles(
    config.cwd,
    [...config.tests, ...config.source],
    config.exclude,
  )) {
    if (isTest(entry.rel)) testEntries.push(entry);
    else if (isSource(entry.rel) && !isSourceExcluded(entry.rel))
      sourceEntries.push(entry);
  }
  const hint = config.configFile
    ? `Check the globs in ${config.configFile}.`
    : "Add a selector-check.config.mjs to say where they live.";
  if (!testEntries.length) {
    throw new ConfigError(
      `No test files found (looked for ${config.tests.join(", ")}). ${hint}`,
    );
  }
  if (!sourceEntries.length) {
    throw new ConfigError(
      `No source files found (looked for ${config.source.join(", ")}). ${hint}`,
    );
  }
  return { testEntries, sourceEntries };
}
