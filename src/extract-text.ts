/**
 * Test-file extraction for languages we don't parse (Java, Python, C#, Ruby, Kotlin...).
 *
 * Works on raw text, so it only sees selectors that are written out in one string:
 * `By.cssSelector("[data-test='save']")`, `By.xpath("//*[@data-test='save']")`, and calls to
 * configured helpers with a literal first argument. Interpolated parts (`{name}`, `${name}`,
 * `%s`) become wildcards; selectors assembled by concatenation are reported as skipped.
 *
 * Ids, classes, names and text are read from the first string of the calls that take them,
 * in the spelling of each language: `By.id("save")`, `(By.ID, "save")`, `By.Id("save")`,
 * `page.get_by_text("Sign in")`, `Page.GetByText("Sign in")`, `click_on "Sign in"`.
 */
import { textWithoutComments } from "./comments.js";
import { applyOperator, namedValue, namesPattern } from "./css.js";
import {
  IGNORE_MARKER,
  type Body,
  type TestFacts,
  type Use,
} from "./extract-tests.js";
import type { ConfiguredHelper } from "./link.js";
import { normalizeText } from "./selector.js";
import { worthKeeping } from "./sinks.js";
import { WILD, collapse } from "./sym.js";

export interface TextMatchers {
  marker: RegExp;
  css: RegExp;
  xpath: RegExp;
  xpathFunction: RegExp;
  helper: RegExp | undefined;
  /** `[data-test-save]`: an attribute whose name is the test id. Not set when those aren't read. */
  named: RegExp | undefined;
  configured: Set<string>;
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
  shorthand = true,
): TextMatchers {
  const names = namesPattern(attributes);
  // Only helpers whose value is the first argument can be read without parsing
  const helperNames = helpers
    .filter((helper) => helper.arg === 0)
    .map((helper) => escapeRegex(helper.name));
  return {
    configured: new Set(attributes.map((name) => name.toLowerCase())),
    named: shorthand
      ? new RegExp(
          `\\[\\s*(data-test-[\\w-]+)\\s*(?:([~|^$*]?)=\\s*(?:${Q}${VALUE}${Q}|([^\\]\\s"'\\\\]+)))?\\s*\\]`,
          "g",
        )
      : undefined,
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
          `(?<![\\w$])(${helperNames.join("|")})\\s*\\(\\s*(?=${STRING})`,
          "g",
        )
      : undefined,
  };
}

/** `{name}`, `${name}`, `#{name}`, `$name`, `%s`: parts filled in at runtime. */
const interpolated = (value: string) =>
  collapse(value.replace(/[$#]?\{[^}]*\}|%[sd]|\$[A-Za-z_]\w*/g, WILD));

// ---------------------------------------------------------------------------
// Calls that take an id, a class, a name or text
// ---------------------------------------------------------------------------

type Language = "jvm" | "python" | "dotnet" | "ruby" | "other";

const languageOf = (file: string): Language =>
  /\.(?:java|kt|kts|groovy|scala)$/.test(file)
    ? "jvm"
    : file.endsWith(".py")
      ? "python"
      : /\.(?:cs|vb|fs)$/.test(file)
        ? "dotnet"
        : file.endsWith(".rb")
          ? "ruby"
          : "other";

/** Where a string literal may start: Python's r"", f"", C#'s @"", $"". */
const STRING = `(?:[rRfFbBuU]{1,2}|[$@]{1,2})?["']`;

/** Reads the string literal at `at`, whichever of these languages wrote it. */
function literal(
  text: string,
  at: number,
): { value: string; end: number } | undefined {
  let i = at;
  let raw = false;
  let verbatim = false;
  for (; i < at + 2; i++) {
    const ch = text[i]!;
    if (ch === "r" || ch === "R") raw = true;
    else if (ch === "@") verbatim = true;
    else if (!/[fFbBuU$]/.test(ch)) break;
  }
  const quote = text[i];
  if (quote !== '"' && quote !== "'") return undefined;
  const triple = text.startsWith(quote.repeat(3), i);
  const close = triple ? quote.repeat(3) : quote;
  let value = "";
  for (let j = i + close.length; j < text.length; j++) {
    const ch = text[j]!;
    if (text.startsWith(close, j)) {
      if (verbatim && text[j + 1] === quote) {
        value += quote; // "" inside a C# verbatim string
        j++;
        continue;
      }
      // What follows may still be part of the value: "#row-" + id
      const tail = /^\s*(?:\+|\.format\b|%\s)/.test(
        text.slice(j + close.length, j + close.length + 12),
      );
      return {
        value: interpolated(tail ? value + WILD : value),
        end: j + close.length,
      };
    }
    if (ch === "\\" && !raw && !verbatim) {
      value += text[++j] ?? "";
    } else if (ch === "\n" && !triple && !verbatim) {
      return undefined;
    } else {
      value += ch;
    }
  }
  return undefined;
}

/** `select_option`, `selectOption` and `SelectOptionAsync` are one name. */
const normalised = (name: string) =>
  name
    .replace(/Async$/, "")
    .replace(/_/g, "")
    .toLowerCase();

/** Selenium's `By`, in every binding: By.id(), By.Id(), (By.ID, ...). */
const BY: Record<string, string> = {
  id: "i",
  classname: "c",
  name: "a:name",
  cssselector: "s",
  css: "s",
  xpath: "x",
  linktext: "t",
  partiallinktext: "t",
};

/** Calls that mean the same whatever they are called on. */
const ANYWHERE: Record<string, string> = {
  // Playwright
  locator: "s",
  framelocator: "s",
  waitforselector: "s",
  queryselector: "s",
  queryselectorall: "s",
  getbytext: "t",
  getbylabel: "t",
  getbyplaceholder: "t",
  getbyalttext: "t",
  getbytitle: "t",
  tohaveclass: "c",
  tocontainclass: "c",
  hasclass: "c",
  containsclass: "c",
  tohaveid: "i",
  hasid: "i",
  // Selenium before version 4
  findelementbyid: "i",
  findelementsbyid: "i",
  findelementbyclassname: "c",
  findelementsbyclassname: "c",
  findelementbyname: "a:name",
  findelementsbyname: "a:name",
  findelementbycssselector: "s",
  findelementsbycssselector: "s",
  findelementbyxpath: "x",
  findelementsbyxpath: "x",
  findelementbylinktext: "t",
  findelementbypartiallinktext: "t",
  // Selenide's selectors and conditions
  byid: "i",
  byclassname: "c",
  byname: "a:name",
  bycssselector: "s",
  byxpath: "x",
  bytext: "t",
  withtext: "t",
  bylinktext: "t",
  bypartiallinktext: "t",
  bytitle: "t",
  cssclass: "c",
  // What a test types is data, not something to look for
  sendkeys: "d",
  presssequentially: "d",
  setvalue: "d",
};

/** Selenide's `$("#save")`, which only Java and its relatives can write. */
const SELENIDE: Record<string, string> = { $: "s", $$: "s", $x: "x", $$x: "x" };

/** Playwright's page actions: a selector first, when they are called on the page. */
const ON_A_PAGE = new Set([
  "click",
  "dblclick",
  "tap",
  "hover",
  "focus",
  "check",
  "uncheck",
  "setchecked",
  "press",
  "fill",
  "type",
  "selectoption",
  "setinputfiles",
  "textcontent",
  "innertext",
  "innerhtml",
  "inputvalue",
  "getattribute",
  "dispatchevent",
  "isvisible",
  "ishidden",
  "isenabled",
  "isdisabled",
  "ischecked",
  "iseditable",
  "draganddrop",
]);
const PAGE = /^(?:page|frame|popup|mainframe|iframe)$/i;
const PAIRS = /^(?:tohaveattribute|hasattribute|byattribute)$/;

const CALL = new RegExp(`([A-Za-z_$][\\w$.]*)\\s*\\(\\s*(?=${STRING})`, "g");
/** Python keeps the strategy and the value apart: (By.ID, "save"). */
const BY_CONSTANT = new RegExp(
  `\\bBy\\.([A-Z_]+)\\s*,\\s*(?:value\\s*=\\s*)?(?=${STRING})`,
  "g",
);
/** The strategy by its WebDriver name: find_element("css selector", ".menu"). */
const BY_NAME = new RegExp(
  `\\b[fF]ind_?[eE]lements?\\s*\\(\\s*["'](id|class name|css selector|xpath|name|link text|partial link text)["']\\s*,\\s*(?=${STRING})`,
  "g",
);
/** Selenium for Ruby: find_element(id: 'save'), find_element(:css, '.menu'). */
const BY_SYMBOL =
  /\bfind_elements?\s*\(?\s*(?::(\w+)\s*,\s*|(\w+):\s*)(?=["'])/g;
const SYMBOLS: Record<string, string> = {
  id: "i",
  class: "c",
  class_name: "c",
  css: "s",
  xpath: "x",
  name: "a:name",
  link: "t",
  link_text: "t",
  partial_link_text: "t",
};
const ROLE = /\b(?:get_by_role|getByRole|GetByRole)\s*\(/g;
/** The accessible name of a role query, as Python, C# and Java pass it. */
const ROLE_NAME = new RegExp(
  `\\b(?:name|Name)\\s*=\\s*(?=${STRING})|\\bsetName\\s*\\(\\s*(?=${STRING})`,
  "g",
);
const HAS_TEXT = new RegExp(
  `\\b(?:has_text|HasText)\\s*=\\s*(?=${STRING})|\\bsetHasText\\s*\\(\\s*(?=${STRING})`,
  "g",
);

/** Capybara. Calls need no brackets, and a symbol may say what the string is. */
const CAPYBARA = new RegExp(
  `(?<![\\w.])(?:page\\.)?(find|all|first|within|have_css|have_selector|have_no_css|have_no_selector|has_css\\?|has_selector\\?|has_no_css\\?|has_no_selector\\?|assert_selector|assert_no_selector|find_by_id|click_on|click_button|click_link|click_link_or_button|find_button|find_link|find_field|fill_in|check|uncheck|choose|have_button|have_link|have_field)[ (]\\s*(?::(\\w+)\\s*,\\s*)?(?=["'])`,
  "g",
);
const CAPYBARA_SELECTOR =
  /^(?:find|all|first|within|have_(?:no_)?(?:css|selector)|has_(?:no_)?(?:css|selector)\?|assert_(?:no_)?selector)$/;
const CAPYBARA_KIND: Record<string, string> = {
  css: "s",
  xpath: "x",
  id: "i",
  field: "t",
  fillable_field: "t",
  button: "t",
  link: "t",
  link_or_button: "t",
  checkbox: "t",
  radio_button: "t",
  select: "t",
};
const CAPYBARA_TYPED = /\bwith:\s*(?=["'])/g;

/**
 * `byId("x")`, `hasClass("x")` and `locator("x")` are ordinary names: a unit test has a
 * `Country.byName("France")` of its own. They are only read in a file that says which browser
 * library it drives, which its imports do, or that calls one in a way nothing else is called.
 */
const FRAMEWORK =
  /selenium|selenide|webdriver|playwright|appium|capybara|watir|\bfind_?elements?\s*\(/i;
/** A Playwright page used without an import, as pytest hands one to a test. */
const DRIVES_A_PAGE =
  /\bpage\s*\.\s*(?:goto|navigate|locator|get_by_|getBy|wait_for_selector|waitForSelector)/i;
/** Capybara is required once for the whole suite, so its specs go by where they are kept... */
const CAPYBARA_FILE =
  /(?:^|\/)(?:system|features?|acceptance|e2e|integration|step_definitions)\//;
/** ...or by what only they do. */
const CAPYBARA_SPEC =
  /\bvisit[ (]|\btype: :(?:system|feature)\b|SystemTestCase|\b(?:feature|scenario)\s*\(?\s*["']/;

/** Calls whose arguments say what must not be there: Selenide's shouldNotHave(cssClass("x")). */
const NEGATING = /^(?:shouldNot\w*|not)$/;

/**
 * Is the call at `index` an argument of one that negates it, however deep:
 * `shouldNot(have(cssClass("x")))`?
 */
function insideNegation(text: string, index: number): boolean {
  let depth = 0;
  for (let i = index - 1; i >= 0 && i > index - 300; i--) {
    const ch = text[i];
    if (ch === ";" || ch === "{" || ch === "}") return false;
    if (ch === ")") depth++;
    else if (ch === "(") {
      if (depth > 0) {
        depth--;
        continue;
      }
      let start = i;
      while (start > 0 && /[\w$]/.test(text[start - 1]!)) start--;
      if (NEGATING.test(text.slice(start, i))) return true;
    }
  }
  return false;
}

/** Index just past the bracket that closes the one at `open`. */
function closing(text: string, open: number, limit = 600): number {
  let depth = 0;
  const end = Math.min(text.length, open + limit);
  for (let i = open; i < end; i++) {
    const ch = text[i];
    if (ch === '"' || ch === "'") {
      i = (literal(text, i)?.end ?? i + 1) - 1;
    } else if (ch === "(") {
      depth++;
    } else if (ch === ")" && --depth === 0) {
      return i + 1;
    }
  }
  return end;
}

/** Finds the calls above and reports what each one asks for. */
function kindQueries(
  text: string,
  file: string,
  add: (index: number, end: number, body: Body) => void,
  typed: Set<string>,
) {
  const language = languageOf(file);
  const named = FRAMEWORK.test(text) || DRIVES_A_PAGE.test(text);
  const query = (index: number, at: number, as: string) => {
    const string = literal(text, at);
    if (!string || !string.value) return undefined;
    if (as === "d") {
      for (const part of string.value.split(WILD)) {
        const words = normalizeText(part).toLowerCase();
        if (words.length > 1) typed.add(words);
      }
    } else if ((as !== "s" && as !== "x") || worthKeeping(string.value)) {
      add(index, string.end, { q: string.value, as });
    }
    return string;
  };

  for (const match of text.matchAll(CALL)) {
    const path = match[1]!;
    const dot = path.lastIndexOf(".");
    const name = normalised(path.slice(dot + 1));
    const owner = path.slice(
      path.lastIndexOf(".", dot - 1) + 1,
      Math.max(dot, 0),
    );
    const at = match.index + match[0].length;
    const onPage = PAGE.test(owner);
    if (!named && !onPage) continue;
    // Asserting that a class or an attribute is absent says nothing about where it is
    // written: Not.ToHaveClass(), not().hasClass(), shouldNotHave(cssClass())
    const negated =
      owner === "Not" ||
      /\bnot\(\)\s*\.\s*$/.test(
        text.slice(Math.max(0, match.index - 12), match.index),
      ) ||
      insideNegation(text, match.index);

    if (PAIRS.test(name)) {
      // toHaveAttribute("name", "email"): the first string names the attribute
      const attribute = literal(text, at);
      const comma =
        attribute &&
        /^\s*,\s*/.exec(text.slice(attribute.end, attribute.end + 20));
      const value = comma && literal(text, attribute.end + comma[0].length);
      if (value && !negated) {
        add(match.index, value.end, {
          q: value.value,
          as: "a",
          on: attribute.value,
        });
      }
      continue;
    }
    if (ON_A_PAGE.has(name) && (onPage || name === "fill" || name === "type")) {
      // page.fill("#email", "me@example.com"), or locator.fill("me@example.com")
      const first = query(match.index, at, onPage ? "s" : "d");
      const comma =
        first && /^\s*,\s*/.exec(text.slice(first.end, first.end + 20));
      if (comma && (name === "fill" || name === "type")) {
        query(match.index, first.end + comma[0].length, "d");
      }
      continue;
    }
    const as = /^(?:By|MobileBy|AppiumBy)$/.test(owner)
      ? BY[name]
      : language === "jvm" && Object.hasOwn(SELENIDE, path)
        ? SELENIDE[path]
        : Object.hasOwn(ANYWHERE, name)
          ? ANYWHERE[name]
          : undefined;
    if (!as) continue;
    if (negated && (as === "c" || as === "i")) continue;
    query(match.index, at, as);
  }

  if (named && text.includes("By.")) {
    for (const match of text.matchAll(BY_CONSTANT)) {
      const as = BY[normalised(match[1]!)];
      if (as) query(match.index, match.index + match[0].length, as);
    }
  }
  if (text.includes("lement")) {
    for (const match of text.matchAll(BY_NAME)) {
      const as = BY[match[1]!.replace(/ /g, "")];
      if (as) query(match.index, match.index + match[0].length, as);
    }
  }
  for (const match of named ? text.matchAll(ROLE) : []) {
    const from = match.index + match[0].length;
    const inside = text.slice(from, closing(text, from - 1));
    for (const name of inside.matchAll(ROLE_NAME)) {
      query(match.index, from + name.index + name[0].length, "t");
    }
  }
  for (const match of named ? text.matchAll(HAS_TEXT) : []) {
    query(match.index, match.index + match[0].length, "t");
  }

  if (
    language === "ruby" &&
    (named || CAPYBARA_FILE.test(file) || CAPYBARA_SPEC.test(text))
  ) {
    for (const match of text.matchAll(BY_SYMBOL)) {
      const as = SYMBOLS[match[1] ?? match[2]!];
      if (as) query(match.index, match.index + match[0].length, as);
    }
    for (const match of text.matchAll(CAPYBARA)) {
      const name = match[1]!;
      const as = CAPYBARA_SELECTOR.test(name)
        ? match[2] === undefined
          ? "s"
          : CAPYBARA_KIND[match[2]]
        : name === "find_by_id"
          ? "i"
          : "t";
      if (as) query(match.index, match.index + match[0].length, as);
    }
    for (const match of text.matchAll(CAPYBARA_TYPED)) {
      query(match.index, match.index + match[0].length, "d");
    }
  }
}

/** A line that holds a comment and nothing else. */
const COMMENT_ONLY = /^\s*(?:\/\/|\/\*|\*|#|--|'|<!--)/;

export function analyzeText(
  original: string,
  matchers: TextMatchers,
  file = "",
): TestFacts {
  // A test that is commented out is not run. Comments become blanks, so every offset and
  // line stays where it was; the ignore markers are read from the text as it was written
  const text = textWithoutComments(original, languageOf(file));
  const uses: Use[] = [];
  const lineStarts = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1)) {
    lineStarts.push(i + 1);
  }
  const hasIgnores = original.includes(IGNORE_MARKER);
  const lineText = (line: number) =>
    original.slice(lineStarts[line]!, lineStarts[line + 1] ?? original.length);
  const covered: [number, number][] = [];

  const addBody = (index: number, length: number, body: Body) => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (lineStarts[mid]! <= index) low = mid;
      else high = mid - 1;
    }
    covered.push([index, index + length]);
    if (hasIgnores) {
      // The marker at the end of the line, or on a line of its own above it. At the end of
      // the line above it is about that line
      if (lineText(low).includes(IGNORE_MARKER)) return;
      const above = low > 0 ? lineText(low - 1) : "";
      if (above.includes(IGNORE_MARKER) && COMMENT_ONLY.test(above)) return;
    }
    uses.push({
      l: low + 1,
      c: index - lineStarts[low]! + 1,
      t: text.slice(index, index + Math.min(length, 120)),
      b: body,
    });
  };
  const add = (index: number, length: number, values: string[]) =>
    addBody(index, length, { v: values });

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
  if (matchers.named && text.includes("[data-test-")) {
    for (const match of text.matchAll(matchers.named)) {
      if (matchers.configured.has(match[1]!.toLowerCase())) continue;
      const value = match[3] ?? match[4];
      add(match.index, match[0].length, [
        namedValue(
          match[1]!,
          match[2] ?? "",
          value === undefined ? undefined : interpolated(value),
        ),
      ]);
    }
  }
  if (matchers.helper) {
    for (const match of text.matchAll(matchers.helper)) {
      // The string in whatever form the language writes it: f"row-{n}", $"row-{n}"
      const value = literal(text, match.index + match[0].length);
      if (value?.value) {
        add(match.index, value.end - match.index, [value.value]);
      }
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

  const typed = new Set<string>();
  kindQueries(
    text,
    file,
    // A use that only starts inside a marker's range is still its own use
    (index, end, body) => addBody(index, end - index + 1, body),
    typed,
  );

  uses.sort((a, b) => a.l - b.l || a.c - b.c);
  return {
    ...(typed.size && { typed: [...typed] }),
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
