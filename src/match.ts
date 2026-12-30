import type { SourceFacts } from "./extract-source.js";
import { bare, isMarked, prefixOf } from "./kinds.js";
import { WILD } from "./sym.js";

export type Tier = "exact" | "pattern" | "loose";

export interface Location {
  file: string;
  line: number;
}

interface Compiled {
  prefix: string;
  suffix: string;
  /** Only needed when the pattern has more than one wildcard. */
  regex: RegExp | undefined;
}

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function compile(pattern: string): Compiled {
  const runs = pattern.split(WILD);
  return {
    prefix: runs[0]!,
    suffix: runs[runs.length - 1]!,
    regex:
      runs.length > 2
        ? new RegExp(`^${runs.map(escapeRegex).join(".*")}$`, "s")
        : undefined,
  };
}

const test = (pattern: Compiled, value: string) =>
  value.length >= pattern.prefix.length + pattern.suffix.length &&
  value.startsWith(pattern.prefix) &&
  value.endsWith(pattern.suffix) &&
  (pattern.regex ? pattern.regex.test(value) : true);

/**
 * True if two wildcard patterns plausibly describe the same composed value. Plain glob
 * intersection is too permissive (`bg-*` intersects `*-anything`), so the static ends of
 * both patterns have to line up.
 */
export function patternsOverlap(a: string, b: string): boolean {
  // A class pattern says nothing about ids or test ids
  if (isMarked(a) || isMarked(b)) {
    const prefix = prefixOf(a);
    if (prefix !== prefixOf(b)) return false;
    a = a.slice(prefix.length);
    b = b.slice(prefix.length);
  }
  const suffixA = a.slice(a.lastIndexOf(WILD) + 1);
  const suffixB = b.slice(b.lastIndexOf(WILD) + 1);
  if (suffixA && suffixB)
    return suffixA.endsWith(suffixB) || suffixB.endsWith(suffixA);
  const prefixA = a.slice(0, a.indexOf(WILD));
  const prefixB = b.slice(0, b.indexOf(WILD));
  if (prefixA && prefixB)
    return prefixA.startsWith(prefixB) || prefixB.startsWith(prefixA);
  return false;
}

/**
 * Finds the patterns that match a value without testing every pattern: patterns are filed
 * under the last (or first) few characters of their static text, so a lookup only tests
 * the handful that could possibly match.
 */
class PatternIndex {
  private static readonly KEY = 3;
  private bySuffix = new Map<string, [string, Compiled][]>();
  private byPrefix = new Map<string, [string, Compiled][]>();
  private unkeyed: [string, Compiled][] = [];

  constructor(patterns: Iterable<[string, Compiled]>) {
    const file = (
      map: Map<string, [string, Compiled][]>,
      key: string,
      entry: [string, Compiled],
    ) => {
      const bucket = map.get(key);
      if (bucket) bucket.push(entry);
      else map.set(key, [entry]);
    };
    for (const entry of patterns) {
      const { prefix, suffix } = entry[1];
      if (suffix.length >= PatternIndex.KEY) {
        file(this.bySuffix, suffix.slice(-PatternIndex.KEY), entry);
      } else if (prefix.length >= PatternIndex.KEY) {
        file(this.byPrefix, prefix.slice(0, PatternIndex.KEY), entry);
      } else {
        this.unkeyed.push(entry);
      }
    }
  }

  /** Calls `found` for each matching pattern; stops early if it returns true. */
  matching(
    value: string,
    found: (pattern: string, compiled: Compiled) => boolean | void,
  ): boolean {
    const buckets = [
      this.bySuffix.get(value.slice(-PatternIndex.KEY)),
      this.byPrefix.get(value.slice(0, PatternIndex.KEY)),
      this.unkeyed,
    ];
    for (const bucket of buckets) {
      if (!bucket) continue;
      for (const [pattern, compiled] of bucket) {
        if (test(compiled, value) && found(pattern, compiled)) return true;
      }
    }
    return false;
  }
}

export interface UnusedAttribute extends Location {
  /** The attribute value; `*` marks parts composed at runtime. */
  value: string;
}

/** The parts of `value` that fall on the wildcards of `pattern`. */
function captures(
  pattern: string,
  compiled: Compiled,
  value: string,
): string[] {
  if (!compiled.regex) {
    return [
      value.slice(
        compiled.prefix.length,
        value.length - compiled.suffix.length,
      ),
    ];
  }
  const regex = new RegExp(
    `^${pattern.split(WILD).map(escapeRegex).join("(.*)")}$`,
    "s",
  );
  return regex.exec(value)?.slice(1) ?? [];
}

export class Corpus {
  readonly exact = new Map<string, Location>();
  readonly vacuous = new Set<string>();
  private patterns = new Map<string, Compiled>();
  private patternLocations = new Map<string, Location>();
  private quiet = new Set<string>();
  private loose = new Set<string>();
  private loosePatterns = new Map<string, Compiled>();
  private cache = new Map<string, Tier | null>();
  private index: PatternIndex | undefined;

  constructor(private strict: boolean) {}

  add(file: string, facts: SourceFacts) {
    this.index = undefined;
    for (const [value, line] of facts.exact) {
      if (!this.exact.has(value)) this.exact.set(value, { file, line });
    }
    for (const [pattern, line] of facts.patterns) {
      if (!this.patterns.has(pattern)) {
        this.patterns.set(pattern, compile(pattern));
        this.patternLocations.set(pattern, { file, line });
      }
    }
    for (const value of facts.quiet) this.quiet.add(value);
    for (const pattern of facts.vacuous) this.vacuous.add(pattern);
    if (facts.kinds) {
      for (const value of facts.kinds) {
        if (!value.includes(WILD)) {
          if (!this.exact.has(value)) this.exact.set(value, { file, line: 0 });
        } else if (!this.patterns.has(value)) {
          this.patterns.set(value, compile(value));
        }
      }
    }
    if (this.strict) return;
    for (const value of facts.loose) this.loose.add(value);
    for (const pattern of facts.loosePatterns) {
      if (!this.loosePatterns.has(pattern))
        this.loosePatterns.set(pattern, compile(pattern));
    }
  }

  /** Values or patterns the user declares as rendered (config `extraPatterns`). */
  addDeclared(value: string) {
    if (value.includes(WILD)) this.patterns.set(value, compile(value));
    else this.exact.set(value, { file: "config", line: 0 });
    this.index = undefined;
  }

  private patternIndex(): PatternIndex {
    return (this.index ??= new PatternIndex(this.patterns));
  }

  /**
   * Test attributes in source that no selector asks for.
   *
   * A value counts as used when a selector names it, when a wildcard selector covers it, or
   * when it is the variable part of a composed attribute that a selector names: with a card
   * rendering `*-card`, the selector `revenue-card` uses both `*-card` and `revenue`.
   */
  unused(literals: Set<string>, wildcards: Set<string>): UnusedAttribute[] {
    // Only test attributes exist for the tests' sake. An id or a class nobody selects is
    // not unused: it is there for labels, styles and scripts.
    const composed = new Set<string>();
    const usedPatterns = new Set<string>();
    const index = this.patternIndex();
    for (const selector of literals) {
      index.matching(selector, (pattern, compiled) => {
        usedPatterns.add(pattern);
        for (const part of captures(pattern, compiled, selector)) {
          composed.add(part);
        }
      });
    }
    for (const pattern of this.patterns.keys()) {
      if (usedPatterns.has(pattern)) continue;
      for (const selector of wildcards) {
        if (patternsOverlap(selector, pattern)) {
          usedPatterns.add(pattern);
          break;
        }
      }
    }

    const wildcardIndex = new PatternIndex(
      [...wildcards].map((wildcard) => [wildcard, compile(wildcard)]),
    );
    const unused: UnusedAttribute[] = [];
    for (const [value, location] of this.exact) {
      if (location.file === "config" || this.quiet.has(value)) continue;
      if (isMarked(value)) continue;
      if (literals.has(value) || composed.has(value)) continue;
      if (wildcardIndex.matching(value, () => true)) continue;
      unused.push({ value, ...location });
    }
    for (const [pattern, location] of this.patternLocations) {
      if (usedPatterns.has(pattern) || this.quiet.has(pattern)) continue;
      unused.push({ value: pattern, ...location });
    }
    return unused.sort((a, b) =>
      a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1,
    );
  }

  /** How (if at all) the source can produce this selector. */
  match(selector: string): Tier | null {
    const cached = this.cache.get(selector);
    if (cached !== undefined) return cached;
    const result = selector.includes(WILD)
      ? this.matchPattern(selector)
      : this.matchLiteral(selector);
    this.cache.set(selector, result);
    return result;
  }

  private matchLiteral(selector: string): Tier | null {
    if (this.exact.has(selector)) return "exact";
    const marked = isMarked(selector);
    // A pattern that opens with a wildcard carries no kind in its static text, so `*-card`
    // on a test attribute must be kept from matching the class `.user-card`
    const sameKind = (pattern: string) => isMarked(pattern) === marked;
    if (this.patternIndex().matching(selector, sameKind)) return "pattern";
    if (this.loose.has(selector)) return "loose";
    for (const pattern of this.loosePatterns.values())
      if (test(pattern, selector)) return "loose";
    if (!marked) return null;
    // Strings found anywhere in source carry no kind: an id or a class may be any of them
    const plain = bare(selector);
    if (this.loose.has(plain)) return "loose";
    for (const [pattern, compiled] of this.loosePatterns) {
      if (!isMarked(pattern) && test(compiled, plain)) return "loose";
    }
    return null;
  }

  private matchPattern(selector: string): Tier | null {
    const compiled = compile(selector);
    const marked = isMarked(selector);
    for (const value of this.exact.keys())
      if (isMarked(value) === marked && test(compiled, value)) return "pattern";
    for (const pattern of this.patterns.keys())
      if (patternsOverlap(selector, pattern)) return "pattern";
    for (const value of this.loose) if (test(compiled, value)) return "loose";
    for (const pattern of this.loosePatterns.keys()) {
      if (patternsOverlap(selector, pattern)) return "loose";
    }
    if (!marked) return null;
    const plain = bare(selector);
    const plainCompiled = compile(plain);
    for (const value of this.loose) {
      if (!isMarked(value) && test(plainCompiled, value)) return "loose";
    }
    for (const pattern of this.loosePatterns.keys()) {
      if (!isMarked(pattern) && patternsOverlap(plain, pattern)) return "loose";
    }
    return null;
  }

  /** The closest attribute value actually present in source, for "did you mean". */
  suggest(selector: string): { value: string; location: Location } | undefined {
    // `[data-test-save]` is the pattern `data-test-save=*`: what can be misspelt is its name
    const name = NAME_ONLY.exec(selector)?.[1];
    if (name) return this.suggestNamed(name);
    if (selector.includes(WILD)) return undefined;
    const prefix = prefixOf(selector);
    const marked = prefix !== "";
    const limit = Math.max(
      2,
      Math.floor((selector.length - prefix.length) / 3),
    );
    let best: { value: string; distance: number } | undefined;
    for (const candidate of this.exact.keys()) {
      if (Math.abs(candidate.length - selector.length) > limit) continue;
      // Only something of the same kind is worth suggesting
      if (marked ? !candidate.startsWith(prefix) : isMarked(candidate))
        continue;
      const distance = editDistance(
        selector,
        candidate,
        best ? best.distance - 1 : limit,
      );
      if (distance !== undefined && (!best || distance < best.distance)) {
        best = { value: candidate, distance };
      }
    }
    return best && { value: best.value, location: this.exact.get(best.value)! };
  }

  /** The closest name among the attributes whose name is the test id. */
  private suggestNamed(
    name: string,
  ): { value: string; location: Location } | undefined {
    // What `data-test-` and `=` add to every name says nothing about how alike two are
    const limit = Math.max(2, Math.ceil((name.length - 11) / 3));
    let best:
      { value: string; distance: number; location: Location } | undefined;
    const consider = (candidate: string, location: Location) => {
      if (!candidate.startsWith("data-test-")) return;
      const end = candidate.indexOf("=");
      if (end === -1) return;
      const other = candidate.slice(0, end + 1);
      if (Math.abs(other.length - name.length) > limit) return;
      const distance = editDistance(
        name,
        other,
        best ? best.distance - 1 : limit,
      );
      if (distance !== undefined && (!best || distance < best.distance)) {
        best = { value: other, distance, location };
      }
    };
    for (const [value, location] of this.exact) consider(value, location);
    for (const [pattern, location] of this.patternLocations) {
      consider(pattern, location);
    }
    return best && { value: best.value, location: best.location };
  }
}

const NAME_ONLY = new RegExp(`^(data-test-[^=${WILD}]+=)${WILD}$`);

/** Levenshtein distance, or undefined once it's certain to exceed `max`. */
export function editDistance(
  a: string,
  b: string,
  max: number,
): number | undefined {
  if (max < 0) return undefined;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const value = Math.min(
        previous[j]! + 1,
        current[j - 1]! + 1,
        previous[j - 1]! + cost,
      );
      current.push(value);
      if (value < rowMin) rowMin = value;
    }
    if (rowMin > max) return undefined;
    previous = current;
  }
  return previous[b.length]! <= max ? previous[b.length] : undefined;
}
