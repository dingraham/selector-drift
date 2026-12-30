import { readFileSync, statSync } from "node:fs";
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
  type KindScan,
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
import {
  NAME_ATTRIBUTES,
  TEXT,
  attributePrefix,
  bare,
  encode,
  isMarked,
  kindOf,
  show,
  type Kind,
  type Levels,
} from "./kinds.js";
import { UseResolver } from "./link.js";
import { Corpus, type Tier, type UnusedAttribute } from "./match.js";
import type { Wanted } from "./selector.js";
import type { KindOptions } from "./source-kinds.js";
import {
  DYN,
  Linker,
  WILD,
  alt,
  display,
  isPureWildcard,
  type Sym,
} from "./sym.js";
import { TextSearch, type TextAnswers } from "./text-search.js";
import { Vendor, type VendorState } from "./vendor.js";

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
  /**
   * What the test asks for; `*` marks parts that are only known at runtime. A test id is
   * shown as it is, the other kinds the way a selector writes them: `#save`, `.menu`,
   * `[name="email"]`, `"Sign in"`.
   */
  selector: string;
  kind: Kind;
  /** `line` is 0 when only the file is known. */
  suggestion?: { value: string; file: string; line: number };
}

export interface CheckResult {
  ok: boolean;
  missing: Finding[];
  /** Selectors of a kind set to "warn" that were not found. They don't fail the check. */
  warnings: Finding[];
  /** Use sites whose selector is entirely dynamic, so nothing could be checked. */
  skipped: UseSite[];
  /** Attribute patterns in source that are too dynamic to match against, e.g. `*-*`. */
  vacuousPatterns: string[];
  /** Test attributes in source that no test selects. Empty when `unused` is "off". */
  unused: UnusedAttribute[];
  /** Whether unused attributes fail the check ("error"), are reported ("warn"), or neither. */
  unusedMode: UnusedMode;
  /** How each kind of selector besides test attributes is treated. */
  selectors: Levels;
  stats: {
    testFiles: number;
    sourceFiles: number;
    /** Selector use sites found in tests. */
    uses: number;
    /** Distinct selectors checked. */
    selectors: number;
    matched: Record<Tier, number>;
    missing: number;
    warnings: number;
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
    super(`selector-drift exceeded its time budget of ${budget}ms`);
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
/** Ember's template-tag files: a script with `<template>` blocks in it. */
const isTemplateTag = (file: string) => /\.g[jt]s$/.test(file);

/**
 * Makes a template-tag file parse as a script, keeping every offset where it was: a
 * `<template>` used as a value becomes a string of the same length, and one that stands on
 * its own in a class or a module becomes blank.
 */
function withoutTemplates(text: string): string {
  return text.replace(
    /<template>[\s\S]*?<\/template>/g,
    (block, offset: number) => {
      const blank = block.replace(/[^\n]/g, " ");
      const before = text.slice(0, offset).trimEnd().slice(-1);
      return before === "" || before === "{" || before === "}" || before === ";"
        ? blank
        : `\`${blank.slice(1, -1)}\``;
    },
  );
}
const isStylesheet = (file: string) =>
  /\.(?:css|scss|sass|less|styl|pcss)$/.test(file);

/** A test that renders markup of its own: a component test, or a page set from a string. */
const INLINE_MARKUP =
  /\b(?:render|mount|shallowMount|setContent)\s*\(|\btemplate\s*:|\bhtml`|\.innerHTML\s*=/;

/** The page an app is mounted in. It sits outside the source directory as often as in it. */
const ROOT_PAGES = [
  "index.html",
  "public/index.html",
  "src/index.html",
  "src/app.html",
];

/** Suggestions compare a selector with everything in source, so only so many are worked out. */
const MAX_SUGGESTIONS = 200;

const sameAnswers = (
  a: Record<string, unknown>,
  b: Record<string, unknown>,
) => {
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => a[key] === b[key])
  );
};

const languageOf = (file: string) =>
  /\.(?:[cm]?|g)ts$/.test(file) ? "ts" : file.endsWith(".tsx") ? "tsx" : "jsx";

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

  // --- What is checked besides test attributes ------------------------------
  const levels = config.selectors;
  const kindOptions: KindOptions = {
    ids: levels.id !== "off",
    classes: levels.class !== "off",
    names:
      levels.name !== "off"
        ? NAME_ATTRIBUTES.map((name) => [name, attributePrefix(name)])
        : [],
  };
  const scansKinds =
    kindOptions.ids || kindOptions.classes || kindOptions.names.length > 0;
  const want: Wanted = {
    ids: kindOptions.ids,
    classes: kindOptions.classes,
    text: levels.text !== "off",
    loose: !config.strict,
    nativeIds: config.dependencies.includes("detox"),
    attributes: new Map(kindOptions.names),
    named: new Map(config.attributes.map((name) => [name.toLowerCase(), ""])),
  };
  const kindScan = (file: string): KindScan | undefined => {
    if (!scansKinds) return undefined;
    const style = isStylesheet(file);
    return {
      options: kindOptions,
      style,
      markup: !style && !isScript(file),
      pug: /\.(?:pug|jade|haml|slim)$/.test(file),
    };
  };

  const { testEntries, sourceEntries, textEntries } = findFiles(config, {
    styles: kindOptions.ids || kindOptions.classes,
    text: want.text,
  });
  const cache = Cache.open(
    cwd,
    VERSION,
    // Text-extracted files bake configured helpers into their facts
    [
      ...config.attributes,
      "|",
      ...config.helpers.map((h) => `${h.name}:${h.arg}`),
      "|",
      `${levels.id !== "off"}${levels.class !== "off"}${levels.name !== "off"}${want.text}`,
    ],
    useCache,
  );

  let parser: Parser | undefined;
  const parse = async (entry: FileEntry): Promise<Parsed> => {
    parser ??= (await import("oxc-parser")) as unknown as Parser;
    const text = readFileSync(entry.abs, "utf8");
    const { program } = parser.parseSync(
      entry.rel,
      isTemplateTag(entry.rel) ? withoutTemplates(text) : text,
      { lang: languageOf(entry.rel) },
    );
    return prepare(program, text);
  };

  // --- How source expressions are evaluated ---------------------------------
  const matchers = sourceMatchers(config.attributes);
  // Parsing is the expensive part, so lowered expressions are shared across files;
  // evaluation is per file because it depends on that file's constants.
  const lowered = new Map<string, Sym>();
  const lowerSource = (expression: string): Sym => {
    let sym = lowered.get(expression);
    if (sym === undefined) {
      try {
        const { program } = parser!.parseSync(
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

  // --- Tests, phase A: per-file facts -------------------------------------
  const css = cssMatchers(config.attributes);
  const text = textMatchers(config.attributes, config.helpers);
  const facts = new Map<string, TestFacts>();
  const parsed = new Map<string, Parsed>();
  for (const entry of testEntries) {
    tick();
    let fileFacts = cache.getTest(entry);
    if (!fileFacts) {
      if (isScript(entry.rel) || isTemplateTag(entry.rel)) {
        const file = await parse(entry);
        parsed.set(entry.rel, file);
        fileFacts = analyze(file, css);
        if (INLINE_MARKUP.test(file.text)) {
          // What the test renders itself is there to be selected, wherever the app is
          const own = extractSource(
            file.text,
            matchers,
            makeEvaluator,
            false,
            kindScan(entry.rel),
          );
          if (own.exact.length || own.patterns.length || own.kinds) {
            fileFacts.own = {
              exact: own.exact,
              patterns: own.patterns,
              // Never reported as unused: it is not the app's
              quiet: [...own.exact, ...own.patterns].map(([value]) => value),
              vacuous: [],
              // Any string of a test is loosely "there", the selectors included
              loose: [],
              loosePatterns: [],
              ...(own.kinds && { kinds: own.kinds }),
            };
          }
        }
      } else {
        // Java, Python, C# and friends: read selectors straight from the text
        fileFacts = analyzeText(
          readFileSync(entry.abs, "utf8"),
          text,
          entry.rel,
        );
      }
      cache.setTest(entry, fileFacts);
    }
    facts.set(entry.rel, fileFacts);
  }

  // --- Tests, phase B: calls to helpers, until no new helpers turn up -------
  const newResolver = () =>
    new UseResolver(facts, css, config.helpers, config.transforms, want);
  let resolver = newResolver();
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
    resolver = newResolver();
  }
  parsed.clear();

  // --- Source: what can the app render? ------------------------------------
  const corpus = new Corpus(config.strict);
  /** Files that are new or modified since the last run. */
  const changed = new Set<string>();
  for (const entry of sourceEntries) {
    let fileFacts: SourceFacts | undefined = cache.getSource(entry);
    if (!fileFacts) {
      tick();
      changed.add(entry.rel);
      parser ??= (await import("oxc-parser")) as unknown as Parser;
      fileFacts = extractSource(
        readFileSync(entry.abs, "utf8"),
        matchers,
        makeEvaluator,
        /\.[cm]?[jt]s$/.test(entry.rel),
        kindScan(entry.rel),
      );
      cache.setSource(entry, fileFacts);
    }
    corpus.add(entry.rel, fileFacts);
  }
  for (const entry of textEntries) {
    if (!cache.track(entry)) changed.add(entry.rel);
  }
  for (const [file, fileFacts] of facts) {
    if (fileFacts.own) corpus.add(file, fileFacts.own);
  }
  for (const pattern of config.extraPatterns)
    corpus.addDeclared(encode(pattern));

  // --- Match ----------------------------------------------------------------
  const ignored = config.ignore.map(globToSelectorRegex);
  const matched: Record<Tier, number> = { exact: 0, pattern: 0, loose: 0 };
  const missing: Finding[] = [];
  const warnings: Finding[] = [];
  const skipped: UseSite[] = [];
  const distinct = new Set<string>();
  // Every test id tests ask for, whether or not it was found: the input to the unused check
  const askedLiterals = new Set<string>();
  const askedWildcards = new Set<string>();
  let uses = 0;
  let ignoredCount = 0;

  // Text a test types in, or holds as data, is text it supplies: the app's source won't
  // have it, and doesn't need to
  const typed = new Set<string>();
  for (const fileFacts of facts.values()) {
    for (const text of fileFacts.typed ?? []) typed.add(text);
  }
  const allTyped = `\n${[...typed].join("\n")}\n`;
  const isSupplied = (value: string) => {
    if (value[0] !== TEXT || !typed.size) return false;
    const parts = bare(value)
      .toLowerCase()
      .split(WILD)
      .map((part) => part.trim())
      .filter((part) => part.length > 1);
    return parts.length > 0 && parts.every((part) => allTyped.includes(part));
  };

  /** Not found in what the source files render: still to be looked for elsewhere. */
  const open: { site: UseSite; value: string; shown: string }[] = [];
  for (const [file, fileFacts] of facts) {
    for (const use of [...fileFacts.uses, ...fileFacts.calls]) {
      const resolved = resolver.resolve(use.b, file);
      // A call that shares a helper's name but isn't one, or that selects nothing checkable
      if (!resolved) continue;
      const values = resolved.filter((value) => !isSupplied(value));
      if (resolved.length && !values.length) continue;
      uses++;
      const site: UseSite = { file, line: use.l, column: use.c, code: use.t };
      const checkable = values.filter((value) => !isPureWildcard(value));
      if (!checkable.length) {
        skipped.push(site);
        continue;
      }
      for (const value of checkable) {
        if (!isMarked(value)) {
          (value.includes(WILD) ? askedWildcards : askedLiterals).add(value);
        }
        const shown = show(value);
        if (ignored.some((regex) => regex.test(shown))) {
          ignoredCount++;
          continue;
        }
        distinct.add(value);
        const tier = corpus.match(value);
        if (tier) matched[tier]++;
        else open.push({ site, value, shown });
      }
    }
  }

  // Text is searched for on demand: see text-search.ts
  let textFound = new Map<string, Tier | null>();
  if (want.text) {
    const mode = config.strict ? "text:strict" : "text";
    const stored = cache.extra<TextAnswers>(mode) ?? {};
    const search = new TextSearch(
      [...sourceEntries, ...textEntries],
      changed,
      stored,
      !config.strict,
      tick,
    );
    textFound = search.lookup(
      open
        .filter((item) => item.value[0] === TEXT)
        .map((item) => bare(item.value)),
    );
    // Written even when empty, so an answer that wasn't asked for again doesn't go stale
    if (!sameAnswers(stored, search.answers)) {
      cache.setExtra(mode, search.answers);
    }
  }
  // Classes and ids the app's dependencies render: see vendor.ts
  const vendor = config.strict
    ? undefined
    : new Vendor(cwd, config.dependencies, cache.extra<VendorState>("vendor"));

  let suggestions = 0;
  for (const { site, value, shown } of open) {
    const kind = kindOf(value);
    const tier =
      kind === "text"
        ? textFound.get(bare(value))
        : vendor?.has(value)
          ? "loose"
          : null;
    if (tier) {
      matched[tier]++;
      continue;
    }
    const suggestion =
      kind !== "text" && suggestions++ < MAX_SUGGESTIONS
        ? corpus.suggest(value)
        : undefined;
    const finding: Finding = {
      ...site,
      selector: shown,
      kind,
      ...(suggestion && {
        suggestion: {
          value: show(suggestion.value),
          ...suggestion.location,
        },
      }),
    };
    if (kind !== "test-id" && levels[kind] === "warn") warnings.push(finding);
    else missing.push(finding);
  }
  if (vendor?.dirty) cache.setExtra("vendor", vendor.state);

  const unused =
    config.unused === "off"
      ? []
      : corpus
          .unused(askedLiterals, askedWildcards)
          .map((attribute) => ({
            ...attribute,
            value: show(attribute.value),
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
    warnings: warnings.sort(byPosition),
    skipped: skipped.sort(byPosition),
    vacuousPatterns: [...corpus.vacuous].map(display).sort(),
    unused,
    unusedMode: config.unused,
    selectors: levels,
    stats: {
      testFiles: testEntries.length,
      sourceFiles: sourceEntries.length,
      uses,
      selectors: distinct.size,
      matched,
      missing: missing.length,
      warnings: warnings.length,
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

function findFiles(
  config: ResolvedConfig,
  /** Whether stylesheets (for classes and ids) and text files are needed at all. */
  also: { styles: boolean; text: boolean },
) {
  const isTest = matcher(config.tests);
  const sourceGlobs = also.styles
    ? [...config.source, ...config.styles]
    : config.source;
  const isSource = matcher(sourceGlobs);
  const isSourceExcluded = matcher(config.sourceExclude);
  const isExcluded = matcher(config.exclude);
  const testEntries: FileEntry[] = [];
  const sourceEntries: FileEntry[] = [];
  /** Read only when a test looks for text: translations, content, fixtures. */
  const textEntries: FileEntry[] = [];
  for (const entry of listFiles(
    config.cwd,
    [...config.tests, ...sourceGlobs, ...(also.text ? config.textFiles : [])],
    config.exclude,
  )) {
    if (isTest(entry.rel)) testEntries.push(entry);
    else if (!isSource(entry.rel)) textEntries.push(entry);
    else if (!isSourceExcluded(entry.rel)) sourceEntries.push(entry);
  }
  if (also.styles && sourceEntries.length) {
    // The page the app is mounted in holds its root element: #app, #root
    const found = new Set(sourceEntries.map((entry) => entry.rel));
    for (const rel of ROOT_PAGES) {
      if (found.has(rel) || isExcluded(rel) || isTest(rel)) continue;
      const abs = path.join(config.cwd, rel);
      try {
        const stat = statSync(abs);
        if (stat.isFile()) {
          sourceEntries.push({
            rel,
            abs,
            mtime: stat.mtimeMs,
            size: stat.size,
          });
        }
      } catch {
        // No such page in this project
      }
    }
  }
  const hint = config.configFile
    ? `Check the globs in ${config.configFile}.`
    : "Add a selector-drift.config.mjs to say where they live.";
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
  return { testEntries, sourceEntries, textEntries };
}
