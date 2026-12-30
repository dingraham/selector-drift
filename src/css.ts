import { NAMED, anyOf } from "./kinds.js";
import { WILD, collapse, isPureWildcard } from "./sym.js";

const escapeRegex = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const camelCase = (attr: string) =>
  attr.replace(/-([a-z0-9])/g, (_, char: string) => char.toUpperCase());

/** Alternation matching any of the attribute names, longest first. */
export const namesPattern = (names: string[]) =>
  [...names]
    .sort((a, b) => b.length - a.length)
    .map(escapeRegex)
    .join("|");

export interface CssMatchers {
  /**
   * Cheap test: does this text contain a selector for one of our attributes? Also true for
   * a selector whose attribute is named by an expression (`[${ATTR}="save"]`), written here
   * with `\0` where the expression stands.
   */
  marker: RegExp;
  /** The same, for the configured attributes only. */
  known: RegExp;
  /** CSS: `[data-test="x"]`, capturing operator and value. */
  selector: RegExp;
  /** XPath: `@data-test="x"`. */
  xpath: RegExp;
  /** XPath: `contains(@data-test, "x")`, `starts-with(...)`, `ends-with(...)`. */
  xpathFunction: RegExp;
  /** The attributes above, in lower case. */
  configured: Set<string>;
  /** Whether attributes named after their element (`data-test-save`) are read. */
  shorthand: boolean;
}

/** `[data-test-save]` and `[data-test-item="3"]`: the attribute's name is the test id. */
const NAMED_SELECTOR =
  /\[\s*(data-test-[\w\uE000-]+)\s*(?:([~|^$*]?)=\s*(?:"([^"]*)"|'([^']*)'|([^\]\s"']+)))?(?:\s+[iIsS])?\s*\]/g;
const NAMED_XPATH =
  /@(data-test-[\w\uE000-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g;

/** The value a selector on a name-carrying attribute stands for: see `NAMED` in kinds.ts. */
export function namedValue(
  name: string,
  operator: string,
  value: string | undefined,
): string {
  // A name that is not known at all says nothing
  if (isPureWildcard(name.slice(NAMED.length))) return WILD;
  return `${name}=${value === undefined ? WILD : applyOperator(operator, value)}`;
}

export function cssMatchers(
  attributes: string[],
  shorthand = true,
): CssMatchers {
  const names = namesPattern(attributes);
  return {
    shorthand,
    marker: new RegExp(
      `\\[\\s*(?:${names})\\s*[~|^$*]?=|@(?:${names})\\s*[=,]|${
        shorthand ? "[\\[@]\\s*data-test-[\\w\\0\\uE000]|" : ""
      }\\[\\0+[~|^$*]?=|@\\0+\\s*=`,
      "i",
    ),
    known: new RegExp(
      `\\[\\s*(?:${names})\\s*[~|^$*]?=|@(?:${names})\\s*[=,]`,
      "i",
    ),
    configured: new Set(attributes.map((name) => name.toLowerCase())),
    // Attribute names are matched without regard to case, as the browser matches them
    selector: new RegExp(
      `\\[\\s*(?:${names})\\s*([~|^$*]?)=\\s*(?:"([^"]*)"|'([^']*)'|([^\\]\\s"']+))(?:\\s+([iIsS]))?\\s*\\]`,
      "gi",
    ),
    xpath: new RegExp(`@(?:${names})\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "g"),
    xpathFunction: new RegExp(
      `(contains|starts-with|ends-with)\\(\\s*@(?:${names})\\s*,\\s*(?:"([^"]*)"|'([^']*)')\\s*\\)`,
      "g",
    ),
  };
}

/** Applies a CSS attribute operator (or its XPath equivalent) to a value. */
export function applyOperator(operator: string, value: string): string {
  switch (operator) {
    case "^":
    case "|":
    case "starts-with":
      return collapse(value + WILD);
    case "$":
    case "ends-with":
      return collapse(WILD + value);
    case "*":
    case "~":
    case "contains":
      return collapse(WILD + value + WILD);
    default:
      return value;
  }
}

/** Index just past the string that opens at `index`. */
export function skipQuoted(text: string, index: number): number {
  const quote = text[index];
  for (let i = index + 1; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === quote) return i + 1;
  }
  return text.length;
}

/** Index of the bracket that closes the one at `index`, or the end of the text. */
export function closing(text: string, index: number): number {
  const open = text[index]!;
  const close = open === "(" ? ")" : "]";
  let depth = 0;
  for (let i = index; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '"' || ch === "'") i = skipQuoted(text, i) - 1;
    else if (ch === "\\") i++;
    else if (ch === open) depth++;
    else if (ch === close && --depth === 0) return i;
  }
  return text.length;
}

const NEGATION = /(?::not|(?<![\w:-])not)\s*\(/g;

/**
 * The selector with what it negates blanked out: `:not([data-test="x"])` and XPath's
 * `not(@data-test="x")` match elements that lack the thing, so they don't ask for it.
 */
export function withoutNegations(selector: string): string {
  if (!selector.includes("not")) return selector;
  let out = selector;
  for (const match of selector.matchAll(NEGATION)) {
    const open = match.index + match[0].length - 1;
    const close = closing(selector, open);
    if (close > open + 1) {
      out =
        out.slice(0, open + 1) +
        " ".repeat(close - open - 1) +
        out.slice(close);
    }
  }
  return out;
}

/**
 * The alternatives of a selector: the parts of a CSS list (`a, b`), or of an XPath union
 * (`//a | //b`) or condition (`@x="a" or @x="b"`). One of them matching is enough.
 */
export function splitAlternatives(selector: string, xpath: boolean): string[] {
  if (xpath ? !/\||\bor\b/.test(selector) : !selector.includes(",")) {
    return [selector];
  }
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i]!;
    if (ch === '"' || ch === "'") i = skipQuoted(selector, i) - 1;
    else if (ch === "\\") i++;
    else if (xpath) {
      // In a path, `or` sits inside the brackets of a condition
      const or =
        ch === "o" &&
        selector[i + 1] === "r" &&
        /[\s)\]]/.test(selector[i - 1] ?? "") &&
        /[\s(@]/.test(selector[i + 2] ?? "");
      if (ch === "|" || or) {
        parts.push(selector.slice(start, i));
        start = i + (or ? 2 : 1);
      }
    } else if (ch === "[" || ch === "(") i = closing(selector, i);
    else if (ch === ",") {
      parts.push(selector.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(selector.slice(start));
  return parts;
}

/**
 * Extracts the attribute values a CSS or XPath selector string asks for, as patterns.
 * `[data-test^="row-"]` becomes `row-*`, `contains(@data-test, "row")` becomes `*row*`.
 * A list of alternatives comes back as one value: see `ANY` in kinds.ts.
 */
export function extractAttrValues(
  selector: string,
  matchers: CssMatchers,
): string[] {
  const text = withoutNegations(selector);
  const xpath = text.includes("@");
  const parts = splitAlternatives(text, xpath);
  if (parts.length === 1) return valuesIn(text, matchers);
  const options = parts.map((part) => valuesIn(part, matchers));
  // An alternative that is unknown can't be held against the others, nor they against it
  const known = options.map((option) =>
    option.filter((value) => !isPureWildcard(value)),
  );
  const values = anyOf(known);
  return values.length || options.every((option) => !option.length)
    ? values
    : [WILD];
}

function valuesIn(selector: string, matchers: CssMatchers): string[] {
  const values: string[] = [];
  for (const match of selector.matchAll(matchers.selector)) {
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    // `[data-test="save" i]` matches any casing: how the value is spelt is not known
    if (match[5] === "i" || match[5] === "I") values.push(WILD);
    else if (value) values.push(applyOperator(match[1]!, value));
  }
  if (selector.includes("@")) {
    for (const match of selector.matchAll(matchers.xpath)) {
      const value = match[1] ?? match[2] ?? "";
      if (value) values.push(value);
    }
    for (const match of selector.matchAll(matchers.xpathFunction)) {
      const value = match[2] ?? match[3] ?? "";
      if (value) values.push(applyOperator(match[1]!, value));
    }
  }
  if (matchers.shorthand && selector.includes(NAMED)) {
    for (const match of selector.matchAll(NAMED_SELECTOR)) {
      if (matchers.configured.has(match[1]!.toLowerCase())) continue;
      values.push(
        namedValue(match[1]!, match[2] ?? "", match[3] ?? match[4] ?? match[5]),
      );
    }
    for (const match of selector.matchAll(NAMED_XPATH)) {
      if (matchers.configured.has(match[1]!.toLowerCase())) continue;
      values.push(namedValue(match[1]!, "", match[2] ?? match[3]));
    }
  }
  return values;
}
