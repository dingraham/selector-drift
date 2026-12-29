import { WILD, collapse } from "./sym.js";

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
}

export function cssMatchers(attributes: string[]): CssMatchers {
  const names = namesPattern(attributes);
  return {
    marker: new RegExp(
      `\\[\\s*(?:${names})\\s*[~|^$*]?=|@(?:${names})\\s*[=,]`,
    ),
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
  return values;
}
