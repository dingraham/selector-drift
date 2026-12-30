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
  hasAnchor,
  sourceMatchers,
  type EvaluatorFactory,
  type KindScan,
  type SourceFacts,
} from "./extract-source.js";
import {
  analyze,
  extractCalls,
  lowerExpression,
  moduleFacts,
  prepare,
  type Comment,
  type Parsed,
  type TestFacts,
} from "./extract-tests.js";
import { listFiles, matcher, type FileEntry } from "./files.js";
import {
  NAME_ATTRIBUTES,
  TEXT,
  alternatives,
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
import { Modules } from "./modules.js";
import type { Wanted } from "./selector.js";
import type { KindOptions } from "./source-kinds.js";
import {
  DYN,
  Linker,
  WILD,
  alt,
  display,
  isPureWildcard,
  type ModuleFacts,
  type Sym,
} from "./sym.js";
import { TextSearch, occurs, type TextAnswers } from "./text-search.js";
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

/** A test file that could not be read as code, so nothing in it was checked. */
export interface Unparsed {
  file: string;
  line: number;
  message: string;
}

export interface CheckResult {
  ok: boolean;
  missing: Finding[];
  /** Test files with a syntax error. They fail the check: their selectors went unread. */
  unparsed: Unparsed[];
  /** Selectors of a kind set to "warn" that were not found. They don't fail the check. */
  warnings: Finding[];
  /**
   * Use sites where nothing could be checked: the selector is only known at runtime, or what
   * is known of it (`*-*`) is too little to tell one element from another.
   */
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
    /** Of those, how many were found, by how sure the match is. */
    matched: Record<Tier, number>;
    /** Findings: one for each place a selector that was not found is used. */
    missing: number;
    unparsed: number;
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
  ): {
    program: { body: unknown[] };
    comments: Comment[];
    errors: {
      message: string;
      labels?: { start: number }[];
    }[];
  };
}

const isScript = (file: string) => /\.[cm]?[jt]sx?$/.test(file);
/** Ember's template-tag files: a script with `<template>` blocks in it. */
const isTemplateTag = (file: string) => /\.g[jt]s$/.test(file);
/** Test suites this does not read: only JavaScript and TypeScript tests are parsed. */
const OTHER_LANGUAGE = /\.(?:py|java|kt|kts|groovy|scala|cs|rb|php|go|robot)$/;
const ISSUES = "https://github.com/dingraham/selector-drift/issues";

/** What a `<template>` follows when it is a value: `render(<template>`, `= <template>`. */
const BEFORE_A_VALUE = /(?:[(=,:[?&|]|=>|\b(?:return|default|yield|await))$/;

/**
 * Makes a template-tag file parse as a script, keeping every offset where it was: a
 * `<template>` used as a value becomes a string of the same length, and one that stands on
 * its own in a class or a module becomes blank. Only what clearly expects a value gets the
 * string: after a field written without a semicolon (`@service router`) a string would not
 * parse, and a file that does not parse is a file that is not checked.
 */
function withoutTemplates(text: string): string {
  return text.replace(
    /<template>[\s\S]*?<\/template>/g,
    (block, offset: number) => {
      const blank = block.replace(/[^\n]/g, " ");
      const before = text.slice(Math.max(0, offset - 40), offset).trimEnd();
      return BEFORE_A_VALUE.test(before) ? `\`${blank.slice(1, -1)}\`` : blank;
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

/** How many files outside the test globs are read because a test imports them. */
const MAX_IMPORTED = 1000;

/**
 * One selector can be seen twice: as a string that names a test attribute, and as the
 * argument of the call it is passed to. Where neither could be read, that is one selector.
 */
function distinctSites(sites: UseSite[]): UseSite[] {
  const byLine = new Map<string, UseSite[]>();
  for (const site of sites) {
    const key = `${site.file}:${site.line}`;
    const kept = byLine.get(key);
    if (!kept) {
      byLine.set(key, [site]);
      continue;
    }
    const at = kept.findIndex(
      (other) =>
        other.code.includes(site.code) || site.code.includes(other.code),
    );
    if (at === -1) kept.push(site);
    else if (site.code.length > kept[at]!.code.length) kept[at] = site;
  }
  return [...byLine.values()].flat();
}

const KNOWN_TEXT = /[\p{L}\p{N}]/u;

/**
 * Too little is known of the value to check it: nothing at all (`*`), or only punctuation
 * around what is unknown (`*-*`), which nearly any attribute in the app would satisfy.
 */
const isVague = (value: string) =>
  value.includes(WILD) && !KNOWN_TEXT.test(bare(value).replaceAll(WILD, ""));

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

  let cache: Cache | undefined;
  const tick = () => {
    if (maxTime !== undefined && performance.now() - started > maxTime) {
      // What was analysed so far is kept, so the next run starts ahead of this one
      // instead of running out of time at the same place
      cache?.save(false);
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
      pug: /\.(?:pug|jade)$/.test(file),
    };
  };

  const { testEntries, sourceEntries, textEntries, isSource, isExcluded } =
    findFiles(config, {
      styles: kindOptions.ids || kindOptions.classes,
      text: want.text,
    });
  cache = Cache.open(
    cwd,
    VERSION,
    // What the facts of a file depend on besides the file itself
    [
      ...config.attributes,
      config.shorthand ? "data-test-*" : "",
      "|",
      ...config.helpers.map((h) => `${h.name}:${h.arg}`),
      "|",
      `${levels.id !== "off"}${levels.class !== "off"}${levels.name !== "off"}${want.text}`,
    ],
    useCache,
  );

  let parser: Parser | undefined;
  const parseWith = (loaded: Parser, entry: FileEntry): Parsed => {
    const text = readFileSync(entry.abs, "utf8");
    const { program, comments, errors } = loaded.parseSync(
      entry.rel,
      isTemplateTag(entry.rel) ? withoutTemplates(text) : text,
      { lang: languageOf(entry.rel) },
    );
    const file = prepare(program, text, comments);
    // The parser gives up on a file it can't read and hands back an empty one
    if (errors.length && !program.body.length && text.trim()) {
      const at = errors[0]!.labels?.[0]?.start ?? 0;
      file.broken = [text.slice(0, at).split("\n").length, errors[0]!.message];
    }
    return file;
  };
  const parse = async (entry: FileEntry): Promise<Parsed> => {
    parser ??= (await import("oxc-parser")) as unknown as Parser;
    return parseWith(parser, entry);
  };

  // --- How source expressions are evaluated ---------------------------------
  const matchers = sourceMatchers(config.attributes, config.shorthand);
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
  const css = cssMatchers(config.attributes, config.shorthand);
  const facts = new Map<string, TestFacts>();
  const parsed = new Map<string, Parsed>();
  const store = cache;
  const analyseTest = async (entry: FileEntry) => {
    tick();
    let fileFacts = store.getTest(entry);
    if (!fileFacts) {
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
          entry.rel,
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
      store.setTest(entry, fileFacts);
    }
    facts.set(entry.rel, fileFacts);
    return fileFacts;
  };
  for (const entry of testEntries) await analyseTest(entry);

  // --- What the tests import from elsewhere --------------------------------
  // Selectors and helpers are often kept outside the test directory, or reached through
  // an alias. A file like that is test code all the same, and is read as such. One that
  // belongs to the app's source is only read for what it declares, when a name leads there
  const entryOf = (rel: string): FileEntry | undefined => {
    const abs = path.join(cwd, rel);
    try {
      const stat = statSync(abs);
      return { rel, abs, mtime: stat.mtimeMs, size: stat.size };
    } catch {
      return undefined;
    }
  };
  const modules = new Modules(cwd, (rel): ModuleFacts | undefined => {
    if (!isScript(rel) || isExcluded(rel)) return undefined;
    const entry = entryOf(rel);
    if (!entry) return undefined;
    let found = store.getModule(entry);
    if (!found && parser) {
      found = moduleFacts(parseWith(parser, entry));
      store.setModule(entry, found);
    }
    return found;
  });
  /** Every file read as test code: the tests, and what they import. */
  const linked = [...testEntries];
  let followsSource = false;
  const visited = new Set<string>();
  for (let at = 0; at < linked.length; at++) {
    const from = linked[at]!.rel;
    const fileFacts = facts.get(from)!;
    const specifiers = new Set([
      ...Object.values(fileFacts.imports).map(([specifier]) => specifier),
      ...fileFacts.stars,
      ...(fileFacts.bare ?? []),
    ]);
    for (const specifier of specifiers) {
      const target = modules.resolve(from, specifier);
      if (!target || facts.has(target) || visited.has(target)) continue;
      visited.add(target);
      if (isExcluded(target)) continue;
      if (isSource(target)) {
        followsSource = true;
        continue;
      }
      if (linked.length - testEntries.length >= MAX_IMPORTED) continue;
      const entry = entryOf(target);
      if (!entry) continue;
      await analyseTest(entry);
      linked.push(entry);
    }
  }

  // --- Tests, phase B: calls to helpers, until no new helpers turn up -------
  // A module of the app's source is parsed when a name is followed into it
  if (followsSource) {
    parser ??= (await import("oxc-parser")) as unknown as Parser;
  }
  const newResolver = () =>
    new UseResolver(
      facts,
      css,
      config.helpers,
      config.transforms,
      want,
      modules,
    );
  let resolver = newResolver();
  for (let round = 0; round < 10; round++) {
    let foundHelpers = false;
    for (const entry of linked) {
      const fileFacts = facts.get(entry.rel)!;
      const wanted = resolver.wanted(fileFacts, entry.rel);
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
  /** Source files with an attribute bound to something they import. */
  const opened: [string, SourceFacts][] = [];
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
        entry.rel,
      );
      cache.setSource(entry, fileFacts);
    }
    if (fileFacts.open) opened.push([entry.rel, fileFacts]);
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

  // Attributes bound to what a source file imports: `data-testid={IDS.save}`. The import is
  // followed now that every file is known, and what it brings is rendered like the rest
  if (opened.length) {
    parser ??= (await import("oxc-parser")) as unknown as Parser;
    const linker = new Linker(
      new Map<string, ModuleFacts>(
        opened.map(([file, fileFacts]) => [
          file,
          { imports: fileFacts.imports ?? {}, stars: [], decls: {} },
        ]),
      ),
      config.transforms,
      modules,
    );
    for (const [file, fileFacts] of opened) {
      const exact: [string, number][] = [];
      const patterns: [string, number][] = [];
      for (const [expression, line] of fileFacts.open!) {
        tick();
        const values = linker.strings(lowerSource(expression), {
          file,
          env: null,
        });
        for (const value of values) {
          if (!value || isPureWildcard(value)) continue;
          if (!value.includes(WILD)) exact.push([value, line]);
          else if (hasAnchor(value)) patterns.push([value, line]);
        }
      }
      if (exact.length || patterns.length) {
        corpus.add(file, {
          exact,
          patterns,
          quiet: [],
          vacuous: [],
          loose: [],
          loosePatterns: [],
        });
      }
    }
  }

  // --- Match ----------------------------------------------------------------
  const unparsed: Unparsed[] = [];
  for (const [file, fileFacts] of facts) {
    if (fileFacts.broken) {
      const [line, message] = fileFacts.broken;
      unparsed.push({ file, line, message });
    }
  }
  const ignored = config.ignore.map(globToSelectorRegex);
  /** How each distinct selector was found, or `null` where it was not. */
  const tiers = new Map<string, Tier | null>();
  const missing: Finding[] = [];
  const warnings: Finding[] = [];
  const skipped: UseSite[] = [];
  const used: UseSite[] = [];
  // Every test id tests ask for, whether or not it was found: the input to the unused check
  const askedLiterals = new Set<string>();
  const askedWildcards = new Set<string>();
  let ignoredCount = 0;

  // Text a test types in, or holds as data, is text it supplies: the app's source won't
  // have it, and doesn't need to. That goes for the file that supplies it and no further:
  // what one test types says nothing about what another expects to read
  const isSupplied = (value: string, typed: string | undefined) => {
    if (value[0] !== TEXT || typed === undefined) return false;
    const parts = bare(value)
      .toLowerCase()
      .split(WILD)
      .map((part) => part.trim())
      .filter((part) => part.length > 1);
    return parts.length > 0 && parts.every((part) => occurs(typed, part));
  };

  /**
   * What a use asks for, as the alternatives that would each do: one, of one value, unless the
   * selector is a list (`a, b`). Kept when none of them was found in what the source files
   * render, to be looked for elsewhere.
   */
  interface Asked {
    value: string;
    shown: string;
    found: boolean;
  }
  const open: { site: UseSite; options: Asked[][] }[] = [];
  for (const [file, fileFacts] of facts) {
    const typed = fileFacts.typed?.length
      ? fileFacts.typed.join("\n")
      : undefined;
    for (const use of [...fileFacts.uses, ...fileFacts.calls]) {
      const resolved = resolver.resolve(use.b, file);
      // A call that shares a helper's name but isn't one, or that selects nothing checkable
      if (!resolved) continue;
      const lists: string[][][] = [];
      let supplied = 0;
      for (const value of resolved) {
        const options = alternatives(value);
        if (
          options.some((option) =>
            option.every((member) => isSupplied(member, typed)),
          )
        ) {
          supplied++;
        } else {
          // An alternative that can't be checked is passed over, not held against the rest
          const known = options.filter((option) => !option.some(isVague));
          if (known.length) lists.push(known);
        }
      }
      if (resolved.length && supplied === resolved.length) continue;
      const site: UseSite = { file, line: use.l, column: use.c, code: use.t };
      used.push(site);
      if (!lists.length) {
        skipped.push(site);
        continue;
      }
      for (const list of lists) {
        const options = list.map((option) =>
          option.map((value): Asked => {
            if (!isMarked(value)) {
              (value.includes(WILD) ? askedWildcards : askedLiterals).add(
                value,
              );
            }
            const shown = show(value);
            if (ignored.some((regex) => regex.test(shown))) {
              ignoredCount++;
              return { value, shown, found: true };
            }
            const tier = corpus.match(value);
            tiers.set(value, tier);
            return { value, shown, found: tier !== null };
          }),
        );
        if (!options.some((option) => option.every((asked) => asked.found))) {
          open.push({ site, options });
        }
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
        .flatMap((item) => item.options.flat())
        .filter((asked) => !asked.found && asked.value[0] === TEXT)
        .map((asked) => bare(asked.value)),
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
  /** Every selector a finding is about, once each. */
  const reported = new Set<string>();
  for (const { site, options } of open) {
    const unfound = new Map<string, Asked>();
    for (const asked of options.flat()) {
      if (asked.found) continue;
      const tier =
        kindOf(asked.value) === "text"
          ? textFound.get(bare(asked.value))
          : vendor?.has(asked.value)
            ? "loose"
            : null;
      if (tier) {
        tiers.set(asked.value, tier);
        asked.found = true;
      } else {
        unfound.set(asked.value, asked);
      }
    }
    // Of a list, one alternative being there is enough. With none there, each part that
    // is not is reported
    if (options.some((option) => option.every((asked) => asked.found))) {
      continue;
    }
    for (const { value, shown } of unfound.values()) {
      reported.add(value);
      const kind = kindOf(value);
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
      if (kind !== "test-id" && levels[kind] === "warn") {
        warnings.push(finding);
      } else {
        missing.push(finding);
      }
    }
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

  const unread = distinctSites(skipped);
  const matched: Record<Tier, number> = { exact: 0, pattern: 0, loose: 0 };
  for (const tier of tiers.values()) if (tier) matched[tier]++;
  cache.save();
  const byPosition = (a: UseSite, b: UseSite) =>
    a.file === b.file
      ? a.line - b.line || a.column - b.column
      : a.file < b.file
        ? -1
        : 1;

  return {
    ok:
      missing.length === 0 &&
      unparsed.length === 0 &&
      !(config.unused === "error" && unused.length > 0),
    missing: missing.sort(byPosition),
    unparsed,
    warnings: warnings.sort(byPosition),
    skipped: unread.sort(byPosition),
    vacuousPatterns: [...corpus.vacuous].map(display).sort(),
    unused,
    unusedMode: config.unused,
    selectors: levels,
    stats: {
      testFiles: testEntries.length,
      sourceFiles: sourceEntries.length,
      uses: distinctSites(used).length,
      // An alternative that was not needed, since another one of its list is rendered,
      // is neither matched nor missing, and is not counted
      selectors:
        matched.exact + matched.pattern + matched.loose + reported.size,
      matched,
      missing: missing.length,
      unparsed: unparsed.length,
      warnings: warnings.length,
      skipped: unread.length,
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
  const isTestExcluded = matcher(config.testExclude);
  const isExcluded = matcher(config.exclude);
  const testEntries: FileEntry[] = [];
  const sourceEntries: FileEntry[] = [];
  /** Read only when a test looks for text: translations, content, fixtures. */
  const textEntries: FileEntry[] = [];
  /** Files the test globs take in that are not JavaScript or TypeScript. */
  let unread = 0;
  for (const entry of listFiles(
    config.cwd,
    [...config.tests, ...sourceGlobs, ...(also.text ? config.textFiles : [])],
    config.exclude,
  )) {
    const asTest = isTest(entry.rel) && !isTestExcluded(entry.rel);
    // Tests are parsed as JavaScript or TypeScript: one in another language is not read
    if (asTest && (isScript(entry.rel) || isTemplateTag(entry.rel))) {
      testEntries.push(entry);
    } else if (asTest && OTHER_LANGUAGE.test(entry.rel)) unread++;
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
    : config.workspaceRoot
      ? "This is the root of a workspace: run the check in the package that holds the tests (--cwd apps/web), or add a selector-drift.config.mjs to say where they live."
      : "Add a selector-drift.config.mjs to say where they live.";
  if (!testEntries.length) {
    throw new ConfigError(
      unread
        ? `No JavaScript or TypeScript test files found (looked for ${config.tests.join(", ")}). Tests in other languages are not supported: ${ISSUES} is where to ask for one.`
        : `No test files found (looked for ${config.tests.join(", ")}). ${hint}`,
    );
  }
  if (!sourceEntries.length) {
    throw new ConfigError(
      `No source files found (looked for ${config.source.join(", ")}). ${hint}`,
    );
  }
  return {
    testEntries,
    sourceEntries,
    textEntries,
    /** Is the file part of the app's source, as far as the globs say? */
    isSource: (rel: string) => isSource(rel) && !isSourceExcluded(rel),
    isExcluded,
  };
}
