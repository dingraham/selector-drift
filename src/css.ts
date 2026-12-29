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
  /** Cheap test: does this text contain an attribute selector for one of our attributes? */
  marker: RegExp;
  /** Global regex capturing operator and value of each attribute selector. */
  selector: RegExp;
}

export function cssMatchers(attributes: string[]): CssMatchers {
  const names = namesPattern(attributes);
  return {
    marker: new RegExp(`\\[\\s*(?:${names})\\s*[~|^$*]?=`),
    selector: new RegExp(
      `\\[\\s*(?:${names})\\s*([~|^$*]?)=\\s*(?:"([^"]*)"|'([^']*)'|([^\\]\\s"']+))(?:\\s+[iIsS])?\\s*\\]`,
      "g",
    ),
  };
}

/**
 * Extracts the attribute values a CSS selector string asks for, as patterns.
 * `[data-test^="row-"]` becomes `row-*`, `[data-test*="row"]` becomes `*row*`, and so on.
 */
export function extractAttrValues(
  css: string,
  matchers: CssMatchers,
): string[] {
  const values: string[] = [];
  for (const match of css.matchAll(matchers.selector)) {
    const operator = match[1];
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    if (!value) continue;
    switch (operator) {
      case "^":
      case "|":
        values.push(collapse(value + WILD));
        break;
      case "$":
        values.push(collapse(WILD + value));
        break;
      case "*":
      case "~":
        values.push(collapse(WILD + value + WILD));
        break;
      default:
        values.push(value);
    }
  }
  return values;
}
