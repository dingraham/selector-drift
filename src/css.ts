import { NAMED } from "./kinds.js";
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
  /** Cheap test: does this text contain a selector for one of our attributes? */
  marker: RegExp;
  /** CSS: `[data-test="x"]`, capturing operator and value. */
  selector: RegExp;
  /** XPath: `@data-test="x"`. */
  xpath: RegExp;
  /** XPath: `contains(@data-test, "x")`, `starts-with(...)`, `ends-with(...)`. */
  xpathFunction: RegExp;
  /** The attributes above, in lower case. */
  configured: Set<string>;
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

export function cssMatchers(attributes: string[]): CssMatchers {
  const names = namesPattern(attributes);
  return {
    marker: new RegExp(
      `\\[\\s*(?:${names})\\s*[~|^$*]?=|@(?:${names})\\s*[=,]|[\\[@]\\s*data-test-[\\w\\0\\uE000]`,
    ),
    configured: new Set(attributes.map((name) => name.toLowerCase())),
    selector: new RegExp(
      `\\[\\s*(?:${names})\\s*([~|^$*]?)=\\s*(?:"([^"]*)"|'([^']*)'|([^\\]\\s"']+))(?:\\s+[iIsS])?\\s*\\]`,
      "g",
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

/**
 * Extracts the attribute values a CSS or XPath selector string asks for, as patterns.
 * `[data-test^="row-"]` becomes `row-*`, `contains(@data-test, "row")` becomes `*row*`.
 */
export function extractAttrValues(
  selector: string,
  matchers: CssMatchers,
): string[] {
  const values: string[] = [];
  for (const match of selector.matchAll(matchers.selector)) {
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    if (value) values.push(applyOperator(match[1]!, value));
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
  if (selector.includes(NAMED)) {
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
