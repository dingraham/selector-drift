/**
 * Test-file extraction for languages we don't parse (Java, Python, C#, Ruby, Kotlin...).
 *
 * Works on raw text, so it only sees selectors that are written out in one string:
 * `By.cssSelector("[data-test='save']")`, `By.xpath("//*[@data-test='save']")`, and calls to
 * configured helpers with a literal first argument. Interpolated parts (`{name}`, `${name}`,
 * `%s`) become wildcards; selectors assembled by concatenation are reported as skipped.
 */
import { applyOperator, namesPattern } from "./css.js";
import { IGNORE_MARKER, type TestFacts, type Use } from "./extract-tests.js";
import type { ConfiguredHelper } from "./link.js";
import { WILD, collapse } from "./sym.js";

export interface TextMatchers {
  marker: RegExp;
  css: RegExp;
  xpath: RegExp;
  xpathFunction: RegExp;
  helper: RegExp | undefined;
}

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// A quote, possibly escaped because the selector sits inside a string of the same kind
const Q = `\\\\?["']`;
// A value: anything up to the next quote. Excluding both quote kinds keeps
// `"[data-test='" + id + "']"` from being read as the value `" + id + "`.
const VALUE = `([^"'\\\\\\]]*)`;

export function textMatchers(
  attributes: string[],
  helpers: ConfiguredHelper[],
): TextMatchers {
  const names = namesPattern(attributes);
  // Only helpers whose value is the first argument can be read without parsing
  const helperNames = helpers
    .filter((helper) => helper.arg === 0)
    .map((helper) => escapeRegex(helper.name));
  return {
    marker: new RegExp(
      `\\[\\s*(?:${names})\\s*[~|^$*]?=|@(?:${names})\\s*[=,]`,
      "g",
    ),
    css: new RegExp(
      `\\[\\s*(?:${names})\\s*([~|^$*]?)=\\s*(?:${Q}${VALUE}${Q}|([^\\]\\s"'\\\\]+))\\s*\\]`,
      "g",
    ),
    xpath: new RegExp(`@(?:${names})\\s*=\\s*${Q}${VALUE}${Q}`, "g"),
    xpathFunction: new RegExp(
      `(contains|starts-with|ends-with)\\(\\s*@(?:${names})\\s*,\\s*${Q}${VALUE}${Q}\\s*\\)`,
      "g",
    ),
    helper: helperNames.length
      ? new RegExp(
          `(?<![\\w$])(${helperNames.join("|")})\\s*\\(\\s*(["'])([^"'\\\\\\n]*)\\2\\s*[,)]`,
          "g",
        )
      : undefined,
  };
}

/** `{name}`, `${name}`, `#{name}`, `%s`: parts filled in at runtime. */
const interpolated = (value: string) =>
  collapse(value.replace(/[$#]?\{[^}]*\}|%[sd]/g, WILD));

export function analyzeText(text: string, matchers: TextMatchers): TestFacts {
  const uses: Use[] = [];
  const lineStarts = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) {
    lineStarts.push(i + 1);
  }
  const hasIgnores = text.includes(IGNORE_MARKER);
  const covered: [number, number][] = [];

  const add = (index: number, length: number, values: string[]) => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (lineStarts[mid]! <= index) low = mid;
      else high = mid - 1;
    }
    covered.push([index, index + length]);
    if (hasIgnores) {
      const from = lineStarts[Math.max(0, low - 1)]!;
      const to = lineStarts[low + 1] ?? text.length;
      if (text.slice(from, to).includes(IGNORE_MARKER)) return;
    }
    uses.push({
      l: low + 1,
      c: index - lineStarts[low]! + 1,
      t: text.slice(index, index + Math.min(length, 120)),
      b: { v: values },
    });
  };

  for (const match of text.matchAll(matchers.css)) {
    const value = match[2] ?? match[3] ?? "";
    if (value) {
      add(match.index, match[0].length, [
        applyOperator(match[1]!, interpolated(value)),
      ]);
    }
  }
  for (const match of text.matchAll(matchers.xpath)) {
    if (match[1]) add(match.index, match[0].length, [interpolated(match[1])]);
  }
  for (const match of text.matchAll(matchers.xpathFunction)) {
    if (match[2]) {
      add(match.index, match[0].length, [
        applyOperator(match[1]!, interpolated(match[2])),
      ]);
    }
  }
  if (matchers.helper) {
    for (const match of text.matchAll(matchers.helper)) {
      if (match[3]) add(match.index, match[0].length, [interpolated(match[3])]);
    }
  }

  // A selector that starts but isn't written out in one piece: visible, but uncheckable
  for (const match of text.matchAll(matchers.marker)) {
    const inside = covered.some(
      ([from, to]) => match.index >= from && match.index < to,
    );
    if (!inside) {
      const end = text.indexOf("\n", match.index);
      const length = (end === -1 ? text.length : end) - match.index;
      add(match.index, length, []);
    }
  }

  uses.sort((a, b) => a.l - b.l || a.c - b.c);
  return {
    imports: {},
    stars: [],
    decls: {},
    uses,
    defs: [],
    callees: [],
    methods: [],
    scanned: [],
    calls: [],
    wdefs: [],
  };
}
