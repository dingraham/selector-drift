import type { SourceFacts } from "./extract-source.js";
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

export class Corpus {
  readonly exact = new Map<string, Location>();
  readonly vacuous = new Set<string>();
  private patterns = new Map<string, Compiled>();
  private loose = new Set<string>();
  private loosePatterns = new Map<string, Compiled>();
  private cache = new Map<string, Tier | null>();

  constructor(private strict: boolean) {}

  add(file: string, facts: SourceFacts) {
    for (const [value, line] of facts.exact) {
      if (!this.exact.has(value)) this.exact.set(value, { file, line });
    }
    for (const pattern of facts.patterns) {
      if (!this.patterns.has(pattern))
        this.patterns.set(pattern, compile(pattern));
    }
    for (const pattern of facts.vacuous) this.vacuous.add(pattern);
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
    for (const pattern of this.patterns.values())
      if (test(pattern, selector)) return "pattern";
    if (this.loose.has(selector)) return "loose";
    for (const pattern of this.loosePatterns.values())
      if (test(pattern, selector)) return "loose";
    return null;
  }

  private matchPattern(selector: string): Tier | null {
    const compiled = compile(selector);
    for (const value of this.exact.keys())
      if (test(compiled, value)) return "pattern";
    for (const pattern of this.patterns.keys())
      if (patternsOverlap(selector, pattern)) return "pattern";
    for (const value of this.loose) if (test(compiled, value)) return "loose";
    for (const pattern of this.loosePatterns.keys()) {
      if (patternsOverlap(selector, pattern)) return "loose";
    }
    return null;
  }

  /** The closest attribute value actually present in source, for "did you mean". */
  suggest(selector: string): { value: string; location: Location } | undefined {
    if (selector.includes(WILD)) return undefined;
    const limit = Math.max(2, Math.floor(selector.length / 3));
    let best: { value: string; distance: number } | undefined;
    for (const candidate of this.exact.keys()) {
      if (Math.abs(candidate.length - selector.length) > limit) continue;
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
}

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
