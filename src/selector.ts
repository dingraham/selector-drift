/**
 * Selector strings: what does a selector ask the page for?
 *
 * Takes the text of a selector as a test wrote it and returns the ids, class names, attribute
 * values and visible text an element must carry to match. It reads, without ever throwing:
 *
 *   - CSS, including the jQuery and Playwright extensions (`:has()`, `:contains()`, `:visible`)
 *   - XPath (`//*[@id="save"]`, `contains(@class, "row")`, `text()="Save"`)
 *   - Playwright selector engines and chains (`css=`, `xpath=`, `id=`, `text=`, `a >> b`)
 *   - WebdriverIO and Puppeteer forms (`.btn=Save`, `aria/Close`, `role/button[name="Save"]`,
 *     `>>>`, `::-p-text(Save)`, `xpath://div`)
 *
 * Unknown spans of the text arrive as WILD and come out as wildcards in the values. A selector
 * counts as dynamic only when an id, class or checked attribute is itself unknown (`#${id}`):
 * a selector that is unknown as a whole may not involve any of them.
 *
 * Anything inside a negation (`:not(.hidden)`, `not(@id="x")`) is left out: such a selector
 * matches elements that lack the thing, so it doesn't require it to exist.
 */
import { applyOperator } from "./css.js";
import { CLASS, ID, TEXT } from "./kinds.js";
import { WILD, collapse, isPureWildcard } from "./sym.js";

export interface Wanted {
  ids: boolean;
  classes: boolean;
  text: boolean;
  /** Accept text whose spelling is only known loosely (`/sign in/i`). */
  loose: boolean;
  /** The tests drive a native app, where `by.id()` is the test id and not a DOM id. */
  nativeIds?: boolean;
  /** Lower-cased attribute name -> the prefix its values are stored under ("" = test id). */
  attributes: Map<string, string>;
  /**
   * Attributes that only count where the test names them outside of brackets:
   * `data-testid=save`, `toHaveAttribute('data-test', 'save')`. Test attributes go here,
   * because `[data-test="save"]` is already found wherever it is written.
   */
  named: Map<string, string>;
}

export interface Parts {
  /** Values to check, each with its kind prefix. */
  values: string[];
  /** Something that would have been checked is only known at runtime. */
  dynamic: boolean;
}

/** Pseudo-classes whose argument is itself a selector the element (or a relative) must match. */
const SELECTOR_PSEUDOS = new Set([
  "is",
  "where",
  "has",
  "matches",
  "any",
  "-webkit-any",
  "-moz-any",
  "host",
  "host-context",
  "slotted",
  "nth-child",
  "nth-last-child",
  // Playwright
  "nth-match",
  "light",
  "left-of",
  "right-of",
  "above",
  "below",
  "near",
]);

/** Pseudo-classes whose argument is text the element must show. */
const TEXT_PSEUDOS = new Set([
  "contains", // jQuery, so Cypress
  "has-text", // Playwright
  "text",
  "text-is",
  "-p-text", // Puppeteer
  "-p-text-normalized",
  "-p-aria",
]);

/** Attributes whose value is text a user reads or hears. */
const TEXT_ATTRIBUTES = new Set([
  "aria-label",
  "aria-placeholder",
  "aria-description",
  "placeholder",
  "title",
  "alt",
]);

const unquote = (text: string) =>
  text.length > 1 &&
  (text[0] === '"' || text[0] === "'") &&
  text.endsWith(text[0])
    ? text.slice(1, -1).replace(/\\(.)/gs, "$1")
    : text;

/** Text as a reader sees it: whitespace runs are one space. */
export const normalizeText = (text: string) => text.replace(/\s+/g, " ").trim();

const TWO_LETTERS = /\p{L}[^]*\p{L}/u;

class Collector {
  readonly values = new Set<string>();
  dynamic = false;
  /** WebdriverIO's text selectors match ids and attributes as substrings. */
  substring = false;

  constructor(readonly want: Wanted) {}

  private add(prefix: string, raw: string) {
    const value = collapse(raw);
    if (!value) return;
    if (isPureWildcard(value)) this.dynamic = true;
    else this.values.add(prefix + value);
  }

  id(value: string) {
    if (this.want.ids) {
      this.add(ID, this.substring && value ? WILD + value + WILD : value);
    }
  }

  className(value: string) {
    if (this.want.classes) this.add(CLASS, value);
  }

  /** Text is only worth checking when it has words in it: not "3", "$" or a regex. */
  text(raw: string) {
    if (!this.want.text) return;
    const value = collapse(normalizeText(raw));
    if (TWO_LETTERS.test(value.replaceAll(WILD, ""))) {
      this.values.add(TEXT + value);
    }
  }

  /**
   * A constraint on the whole `class` attribute, which holds a list. `first` and `last` say
   * whether the constraint is anchored to the start and the end of the attribute.
   */
  private classList(value: string, first: boolean, last: boolean) {
    if (!this.want.classes) return;
    const leading = /^\s/.test(value);
    const trailing = /\s$/.test(value);
    const tokens = value.split(/\s+/).filter(Boolean);
    tokens.forEach((token, index) => {
      // Only the outermost tokens can be cut short by the edge of the constraint
      const open = index === 0 && !first && !leading;
      const close = index === tokens.length - 1 && !last && !trailing;
      this.className((open ? WILD : "") + token + (close ? WILD : ""));
    });
  }

  /**
   * `operator` is a CSS attribute operator without its `=`: "", "~", "|", "^", "$" or "*".
   * `named` says the test named the attribute outside of a bracket selector.
   */
  attribute(
    rawName: string,
    rawOperator: string,
    value: string,
    named = false,
  ) {
    const name = rawName.toLowerCase();
    const operator = this.substring && rawOperator === "" ? "*" : rawOperator;
    if (name.includes(WILD)) {
      this.dynamic = true;
    } else if (name === "id") {
      if (this.want.ids) this.add(ID, applyOperator(operator, value));
    } else if (name === "for") {
      // `label[for="email"]` points at the element with that id
      if (this.want.ids) this.add(ID, applyOperator(operator, value));
    } else if (name === "class") {
      if (rawOperator === "~") this.className(value);
      else if (rawOperator === "|") this.className(value + WILD);
      else {
        this.classList(
          value,
          rawOperator !== "$" && rawOperator !== "*",
          rawOperator !== "^" && rawOperator !== "*",
        );
      }
    } else if (TEXT_ATTRIBUTES.has(name)) {
      this.text(value);
    } else {
      const prefix =
        this.want.attributes.get(name) ??
        (named ? this.want.named.get(name) : undefined);
      if (prefix !== undefined)
        this.add(prefix, applyOperator(operator, value));
    }
  }
}

// ---------------------------------------------------------------------------
// Scanning helpers
// ---------------------------------------------------------------------------

/** Index just past the string that opens at `index`. */
function skipQuoted(text: string, index: number): number {
  const quote = text[index];
  for (let i = index + 1; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === quote) return i + 1;
  }
  return text.length;
}

/** Index of the bracket that closes the one at `index`, or the end of the text. */
function closing(text: string, index: number): number {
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

/** Reads a CSS identifier, resolving escapes (`md\:flex` is the class `md:flex`). */
function readIdent(
  text: string,
  index: number,
  digitFirst: boolean,
): { name: string; end: number } {
  let name = "";
  let i = index;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === "\\") {
      const hex = /^[0-9a-fA-F]{1,6}/.exec(text.slice(i + 1, i + 7));
      if (hex) {
        const point = parseInt(hex[0], 16);
        name +=
          point > 0 && point <= 0x10ffff
            ? String.fromCodePoint(point)
            : "\uFFFD";
        i += 1 + hex[0].length;
        if (text[i] === " ") i++;
      } else if (i + 1 < text.length) {
        name += text[i + 1];
        i += 2;
      } else {
        i++;
      }
      continue;
    }
    const code = ch.charCodeAt(0);
    const letter =
      (code >= 97 && code <= 122) ||
      (code >= 65 && code <= 90) ||
      code === 95 ||
      code === 45 ||
      code >= 0xa0;
    const digit = code >= 48 && code <= 57;
    if (!letter && !(digit && (digitFirst || name.length > 0))) break;
    name += ch;
    i++;
  }
  return { name, end: i };
}

// ---------------------------------------------------------------------------
// CSS
// ---------------------------------------------------------------------------

const ATTRIBUTE =
  /^\s*([^\s~|^$*!=]+)\s*(?:([~|^$*!]?)=\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^\s"']*)))?\s*([a-zA-Z])?\s*$/s;

function scanAttribute(inner: string, out: Collector) {
  const match = ATTRIBUTE.exec(inner);
  if (!match) return;
  const [, name, operator, double, single, plain, flag] = match;
  if (operator === undefined) return; // `[disabled]`: presence only
  if (operator === "!") return; // jQuery's "not equal"
  if (flag === "i" || flag === "I") return; // case-insensitive: the spelling is unknown
  const quoted = double ?? single;
  const value =
    quoted !== undefined ? quoted.replace(/\\(.)/gs, "$1") : (plain ?? "");
  out.attribute(name!, operator, value);
}

function scanCss(text: string, out: Collector) {
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === '"' || ch === "'") {
      i = skipQuoted(text, i);
    } else if (ch === "\\") {
      i += 2;
    } else if (ch === "#") {
      const { name, end } = readIdent(text, i + 1, true);
      out.id(name);
      i = Math.max(end, i + 1);
    } else if (ch === ".") {
      const { name, end } = readIdent(text, i + 1, false);
      out.className(name);
      i = Math.max(end, i + 1);
    } else if (ch === "[") {
      const close = closing(text, i);
      scanAttribute(text.slice(i + 1, close), out);
      i = close + 1;
    } else if (ch === ":") {
      const start = text[i + 1] === ":" ? i + 2 : i + 1;
      const { name, end } = readIdent(text, start, false);
      i = Math.max(end, start);
      if (text[i] === "(") {
        const close = closing(text, i);
        const inner = text.slice(i + 1, close);
        const pseudo = name.toLowerCase();
        // `:not(...)` says nothing about what must exist, so it is skipped
        if (SELECTOR_PSEUDOS.has(pseudo)) scanCss(inner, out);
        else if (TEXT_PSEUDOS.has(pseudo)) out.text(unquote(inner.trim()));
        else if (pseudo === "-p-xpath") scanXPath(inner, out);
        i = close + 1;
      }
    } else {
      // A tag name, a combinator, or a span we know nothing about
      i++;
    }
  }
}

// ---------------------------------------------------------------------------
// XPath
// ---------------------------------------------------------------------------

const STRING = `(?:"([^"]*)"|'([^']*)')`;
/** The text of the context node, however it is spelled. */
const NODE_TEXT = `(?:text\\(\\)|normalize-space\\(\\s*(?:\\.|text\\(\\))?\\s*\\)|(?<![\\w./@)\\]])\\.(?![\\w./]))`;
const XPATH_EQUALS = new RegExp(`@([\\w:.-]+)\\s*(!?=)\\s*${STRING}`, "g");
const XPATH_FUNCTION = new RegExp(
  `\\b(contains|starts-with|ends-with)\\(\\s*@([\\w:.-]+)\\s*,\\s*${STRING}\\s*\\)`,
  "g",
);
/** The usual way to test for one class: contains(concat(' ', normalize-space(@class), ' '), ' x ') */
const XPATH_CLASS_TOKEN = new RegExp(
  `contains\\(\\s*concat\\(\\s*(["'])\\s+\\1\\s*,\\s*(?:normalize-space\\(\\s*@class\\s*\\)|@class)\\s*,\\s*(["'])\\s+\\2\\s*\\)\\s*,\\s*${STRING}\\s*\\)`,
  "g",
);
const XPATH_ID = new RegExp(`(?<![\\w-])id\\(\\s*${STRING}\\s*\\)`, "g");
const XPATH_TEXT_EQUALS = new RegExp(`${NODE_TEXT}\\s*=\\s*${STRING}`, "g");
const XPATH_TEXT_FUNCTION = new RegExp(
  `\\b(?:contains|starts-with|ends-with)\\(\\s*${NODE_TEXT}\\s*,\\s*${STRING}\\s*\\)`,
  "g",
);
const XPATH_NOT = /\bnot\s*\(/g;
const XPATH_OPERATORS: Record<string, string> = {
  contains: "*",
  "starts-with": "^",
  "ends-with": "$",
};

function scanXPath(text: string, out: Collector) {
  const negated: [number, number][] = [];
  for (const match of text.matchAll(XPATH_NOT)) {
    const open = match.index + match[0].length - 1;
    negated.push([open, closing(text, open)]);
  }
  const wanted = (index: number) =>
    !negated.some(([from, to]) => index > from && index < to);

  const classTokens: [number, number][] = [];
  for (const match of text.matchAll(XPATH_CLASS_TOKEN)) {
    classTokens.push([match.index, match.index + match[0].length]);
    if (wanted(match.index)) {
      out.attribute("class", "~", (match[3] ?? match[4] ?? "").trim());
    }
  }
  for (const match of text.matchAll(XPATH_EQUALS)) {
    if (match[2] === "=" && wanted(match.index)) {
      out.attribute(match[1]!, "", match[3] ?? match[4] ?? "");
    }
  }
  for (const match of text.matchAll(XPATH_FUNCTION)) {
    if (!wanted(match.index)) continue;
    const inToken = classTokens.some(
      ([from, to]) => match.index >= from && match.index < to,
    );
    if (inToken) continue;
    out.attribute(
      match[2]!,
      XPATH_OPERATORS[match[1]!]!,
      match[3] ?? match[4] ?? "",
    );
  }
  for (const match of text.matchAll(XPATH_ID)) {
    if (wanted(match.index)) out.id(match[1] ?? match[2] ?? "");
  }
  if (out.want.text) {
    for (const regex of [XPATH_TEXT_EQUALS, XPATH_TEXT_FUNCTION]) {
      for (const match of text.matchAll(regex)) {
        if (wanted(match.index)) out.text(match[1] ?? match[2] ?? "");
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Everything else: engines, chains and framework shorthands
// ---------------------------------------------------------------------------

/** Splits on `>>` (Playwright), `>>>` (WebdriverIO) and `>>>>` (Puppeteer) outside brackets. */
function splitChain(text: string): string[] {
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '"' || ch === "'") i = skipQuoted(text, i) - 1;
    else if (ch === "\\") i++;
    else if (ch === "[" || ch === "(") i = closing(text, i);
    else if (ch === ">" && text[i + 1] === ">") {
      parts.push(text.slice(start, i));
      while (text[i + 1] === ">") i++;
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

/** Index of the first `=` that isn't inside brackets or a string, or -1. */
function topLevelEquals(text: string): number {
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === '"' || ch === "'") i = skipQuoted(text, i) - 1;
    else if (ch === "\\") i++;
    else if (ch === "[" || ch === "(") i = closing(text, i);
    else if (ch === "=") return i;
  }
  return -1;
}

// Playwright's rule for `engine=body`; Puppeteer and WebdriverIO also write `engine/body`
const ENGINE = /^([A-Za-z_][\w+:*-]*)=([\s\S]*)$/;
const SLASH_ENGINE = /^(aria|role|text|xpath|pierce)\/([\s\S]*)$/;
/** WebdriverIO: a locator strategy named outright, `xpath://div` or `id:save`. */
const STRATEGY =
  /^(id|css selector|xpath|name|class name|link text|partial link text|tag name|accessibility id|-android [a-z]+|-ios [a-z ]+):([\s\S]+)$/;
/** The accessible name in `role=button[name="Save"]`. */
const ROLE_NAME = /\[\s*name\s*=\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')/;

const isNamed = (name: string, want: Wanted) =>
  want.attributes.has(name) || want.named.has(name);

function scanEngine(name: string, body: string, out: Collector) {
  switch (name) {
    case "css":
    case "css selector":
    case "pierce":
    case "internal:testid":
      return scanCss(body, out);
    case "xpath":
      return scanXPath(body, out);
    case "text":
    case "aria":
    case "link text":
    case "partial link text": {
      const text = body.trim();
      // `text=/Log\s*in/i` is a regular expression
      if (!text.startsWith("/")) out.text(unquote(text));
      return;
    }
    case "role": {
      const match = ROLE_NAME.exec(body);
      if (match)
        out.text((match[1] ?? match[2] ?? "").replace(/\\(.)/gs, "$1"));
      return;
    }
    case "class name":
      return out.attribute("class", "", body.trim());
    default:
      // `id=save`, `data-testid=save`, `name=email`. Anything else selects by position
      // or is a tag name followed by text (`h1=Welcome`).
      if (name === "id" || isNamed(name, out.want)) {
        out.attribute(name, "", unquote(body.trim()), true);
      }
  }
}

function scanPart(part: string, out: Collector) {
  if (!part) return;
  const first = part[0]!;
  if (first === "@") return; // a Cypress alias
  const strategy = STRATEGY.exec(part);
  if (strategy) return scanEngine(strategy[1]!, strategy[2]!, out);
  if (
    first === "/" ||
    first === "(" ||
    part.startsWith("..") ||
    part.startsWith("./") ||
    part.startsWith("*/")
  ) {
    return scanXPath(part, out);
  }
  // Playwright: a quoted string on its own selects by text
  if (
    (first === '"' || first === "'") &&
    part.length > 1 &&
    part.endsWith(first)
  )
    return out.text(unquote(part));
  // WebdriverIO: link text and partial link text
  if (first === "=") return out.text(part.slice(1));
  if (part.startsWith("*=")) return out.text(part.slice(2));
  // WebdriverIO: accessibility id and tag name
  if (first === "~" || first === "<") return;

  const slash = SLASH_ENGINE.exec(part);
  if (slash) return scanEngine(slash[1]!, slash[2]!, out);
  const engine = ENGINE.exec(part);
  if (engine) {
    const name = engine[1]!.toLowerCase().replace(/:light$/, "");
    // WebdriverIO's "element with text": `h1=Welcome`, `button*=Save`
    const known =
      name === "id" ||
      name === "css" ||
      name === "xpath" ||
      name === "text" ||
      name === "role" ||
      name === "pierce" ||
      name === "aria" ||
      name === "nth" ||
      name === "visible" ||
      name.startsWith("internal:") ||
      name.startsWith("_") ||
      isNamed(name, out.want);
    if (known) return scanEngine(name, engine[2]!, out);
    return out.text(engine[2]!);
  }
  const equals = topLevelEquals(part);
  if (equals === -1) return scanCss(part, out);
  // WebdriverIO's "element with text" again, on a class, id or attribute: `.btn=Save`,
  // `#title*=Intro`. The class is matched as a token, the id and attribute as substrings.
  out.substring = true;
  scanCss(part.slice(0, equals).replace(/[.*]+$/, ""), out);
  out.substring = false;
  out.text(part.slice(equals + 1));
}

/**
 * The ids, classes, attribute values and text a selector requires.
 * `xpath` says the text is known to be XPath (it came from `By.xpath` or similar); otherwise
 * the language is worked out from the text the way the test frameworks do it.
 */
export function selectorParts(
  selector: string,
  xpath: boolean,
  want: Wanted,
): Parts {
  const out = new Collector(want);
  const text = selector.trim();
  if (xpath) scanXPath(text, out);
  else for (const part of splitChain(text)) scanPart(part.trim(), out);
  return { values: [...out.values], dynamic: out.dynamic };
}

/** A value passed where the test names the attribute separately: `By.id(value)`. */
export function valueParts(
  attribute: string,
  value: string,
  want: Wanted,
): Parts {
  const out = new Collector(want);
  out.attribute(attribute, "", value, true);
  return { values: [...out.values], dynamic: out.dynamic };
}

/** Text passed on its own: `getByText(value)`, `cy.contains(value)`. */
export function textParts(value: string, want: Wanted): Parts {
  const out = new Collector(want);
  out.text(value);
  return { values: [...out.values], dynamic: false };
}
