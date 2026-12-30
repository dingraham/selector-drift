/**
 * Frontend-source extraction: what attribute values can this file render?
 *
 * Works on raw text, so one scanner covers Vue templates, JSX, HTML and plain script files.
 * Three tiers come out of it:
 *   - exact:    literal values written directly on a test attribute (`data-test="save"`)
 *   - patterns: composed values on a test attribute (`:data-test="`${id}-card`"` -> `*-card`)
 *   - loose:    every other identifier-like string in the file. Attribute values are often
 *               passed through props and variables, so these keep the check from failing on
 *               selectors the app really does render. `--strict` turns this tier off.
 */
import { camelCase, namesPattern } from "./css.js";
import { IGNORE_MARKER } from "./extract-tests.js";
import { NAMED, bare } from "./kinds.js";
import { extractKinds, fillHoles, type KindOptions } from "./source-kinds.js";
import { WILD, collapse, isPureWildcard } from "./sym.js";

export interface SourceFacts {
  /** [value, line] */
  exact: [string, number][];
  /** [pattern, line] */
  patterns: [string, number][];
  /** Attributes marked `selector-drift-ignore`: rendered, but never reported as unused. */
  quiet: string[];
  /** Attribute patterns with too little static text to match on (e.g. `*-*`). */
  vacuous: string[];
  loose: string[];
  loosePatterns: string[];
  /**
   * Ids, classes and named attributes on elements, each with its kind prefix; the ones with
   * a wildcard are patterns. Kept apart from `exact` because there are many and their lines
   * are never reported.
   */
  kinds?: string[];
}

/** What to read besides test attributes, and what sort of file this is. */
export interface KindScan {
  options: KindOptions;
  /** A stylesheet: nothing in it is rendered, but it names the classes the app uses. */
  style: boolean;
  /** HTML or a template language, as opposed to a script. */
  markup: boolean;
  /** A Pug template, where `form#login.card` puts the id and classes on the tag. */
  pug?: boolean;
}

export interface SourceMatchers {
  staticAttr: RegExp;
  boundAttr: RegExp;
  jsxAttr: RegExp;
  objectKey: RegExp;
  angularBound: RegExp;
  angularStatic: RegExp;
  hostBinding: RegExp;
  /** `setAttribute('data-test', ...)` and `dataset.test = ...`. */
  setAttribute: RegExp;
  /** The configured attribute names, in lower case. */
  configured: Set<string>;
}

/** Evaluates a bound-attribute expression to the patterns it can produce. */
export type ExpressionEvaluator = (expression: string) => string[];

/**
 * Makes an evaluator for one file, given the string constants that file declares
 * (name -> possible values), so `data-testid={SAVE}` resolves when `SAVE` is local.
 */
export type EvaluatorFactory = (
  constants: Record<string, string[]>,
) => ExpressionEvaluator;

export function sourceMatchers(attributes: string[]): SourceMatchers {
  // `data-testid` is also written `dataTestid` / `dataTestId` when passed as a prop
  const camel = attributes.flatMap((attr) => {
    const name = camelCase(attr);
    return [name, name.replace(/id$/, "Id")];
  });
  // The usual prop names for handing a test id down to a child component
  if (attributes.some((attr) => /^data-test-?id$/.test(attr))) {
    camel.push("testId", "testID");
  }
  const names = namesPattern(attributes);
  // `data-test-id` is `dataset.testId`
  const dataset = attributes
    .filter((attr) => attr.startsWith("data-"))
    .map((attr) => camelCase(attr.slice(5)));
  const all = namesPattern([...new Set([...attributes, ...camel])]);
  const bare = namesPattern([...new Set(camel)]);
  const quoted = namesPattern([...new Set([...attributes, ...camel])]);
  return {
    configured: new Set(attributes.map((name) => name.toLowerCase())),
    // data-test="value"
    staticAttr: new RegExp(
      `(?<![\\w:@#.\\-\\[$])(?:${all})\\s*=\\s*(?:"([^"\\n]*)"|'([^'\\n]*)')`,
      "g",
    ),
    // :data-test="expression" / v-bind:data-test="expression"
    boundAttr: new RegExp(
      `(?::|v-bind:)(?:${all})\\s*=\\s*(?:"([^"]*)"|'([^']*)')`,
      "g",
    ),
    // data-test={expression}
    jsxAttr: new RegExp(`(?<![\\w:@#.\\-\\[$])(?:${all})\\s*=\\s*\\{`, "g"),
    // { 'data-test': value } / { dataTest: value }
    objectKey: new RegExp(
      `(?:(['"])(?:${quoted})\\1|(?<![\\w$.\\-])(?:${bare}))\\s*:\\s*(?=['"\`])`,
      "g",
    ),
    // Angular: [attr.data-test]="expression", [dataTest]="expression" on a component, and
    // the same keys in `host: { '[attr.data-test]': 'expression' }`
    angularBound: new RegExp(
      `\\[(?:attr\\.(?:${names})|(?:${bare}))\\]['"]?\\s*[=:]\\s*(?:"([^"]*)"|'([^']*)')`,
      "g",
    ),
    // Angular: attr.data-test="row-{{ id }}"
    angularStatic: new RegExp(
      `(?<![\\w\\[])attr\\.(?:${names})\\s*=\\s*(?:"([^"\\n]*)"|'([^'\\n]*)')`,
      "g",
    ),
    // The DOM, jQuery and D3: el.setAttribute('data-test', 'save'), $(el).attr('data-test',
    // 'save'), el.dataset.test = 'save'
    setAttribute: new RegExp(
      `(?:setAttribute|\\.attr|\\.prop)\\(\\s*(['"])(?:${names})\\1\\s*,\\s*(?=['"\`])` +
        (dataset.length
          ? `|\\.dataset\\.(?:${namesPattern(dataset)})\\s*=\\s*(?=['"\`])`
          : ""),
      "g",
    ),
    // Angular: @HostBinding('attr.data-test') testId = 'value'
    hostBinding: new RegExp(
      `@HostBinding\\(\\s*['"]attr\\.(?:${names})['"]\\s*\\)\\s*(?:(?:public|private|protected|readonly)\\s+)*[\\w$]+\\s*(?::[^=;\\n]+)?=\\s*(?=['"\`])`,
      "g",
    ),
  };
}

/** A composed pattern is only usable if it has a meaningful static run, like `-card`. */
export const hasAnchor = (pattern: string) =>
  pattern
    .split(WILD)
    .some(
      (run) => run.length >= 3 && (run.match(/[a-z0-9]/gi) ?? []).length >= 2,
    );

const LOOSE_TOKEN = /^[A-Za-z0-9\uE000][\w\uE000-]*$/;

export const templateToPattern = (body: string) =>
  collapse(body.replace(/\$\{[^}]*\}/g, WILD));

/** Reads a JS string or template literal starting at `index`; returns its pattern. */
function readLiteral(
  text: string,
  index: number,
): { value: string; end: number } | undefined {
  const quote = text[index];
  let value = "";
  for (let i = index + 1; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "\\") {
      value += text[++i] ?? "";
    } else if (ch === quote) {
      return {
        value: quote === "`" ? templateToPattern(value) : value,
        end: i + 1,
      };
    } else if (ch === "\n" && quote !== "`") {
      return undefined;
    } else {
      value += ch;
    }
  }
  return undefined;
}

const CONSTANT =
  /\b(const|let|var)\s+([A-Za-z_$][\w$]*)\s*(?::[^=;\n]+)?=\s*(?=['"`])/g;
/** Class fields, optionally decorated: `@Input() readonly testId = 'save'`. */
const CLASS_FIELD =
  /^[ \t]*(?:@\w+\([^)\n]*\)\s*)*((?:(?:public|private|protected|readonly|static|override|declare)\s+)*)([A-Za-z_$][\w$]*)\s*(?::[^=;\n]+)?=\s*(?=['"`])/gm;
/** What may follow a literal for it to be the whole initializer. */
const END_OF_INITIALIZER = /^[ \t]*(?:;|\r?\n|$|as\s+const\b)/;

/**
 * String-valued declarations anywhere in the file, by name: `const NAME = 'value'` and class
 * fields. Anything that can be reassigned (or set from outside, like an `@Input()`) also gets
 * a wildcard, since the initial value is only one of the values it can hold.
 */
function stringConstants(
  text: string,
  classFields: boolean,
): Record<string, string[]> {
  const constants: Record<string, string[]> = Object.create(null);
  const collect = (
    regex: RegExp,
    isFixed: (match: RegExpExecArray) => boolean,
  ) => {
    for (const match of text.matchAll(regex)) {
      const literal = readLiteral(text, match.index + match[0].length);
      if (!literal) continue;
      if (!END_OF_INITIALIZER.test(text.slice(literal.end, literal.end + 16))) {
        continue; // `'a' + b`, `'a'.toUpperCase()`: not a plain string
      }
      const values = (constants[match[2]!] ??= []);
      const fixed = isFixed(match);
      // An empty default (`@Input() dataTest = ''`) says nothing about what gets rendered
      if (literal.value || fixed) values.push(literal.value);
      if (!fixed) values.push(WILD);
    }
  };
  collect(CONSTANT, (match) => match[1] === "const");
  if (classFields) {
    collect(
      CLASS_FIELD,
      (match) => match[1]!.includes("readonly") && !match[0].includes("@"),
    );
  }
  return constants;
}

const isAttributeNameCode = (code: number) =>
  (code >= 97 && code <= 122) || // a-z
  (code >= 65 && code <= 90) || // A-Z
  (code >= 48 && code <= 57) || // 0-9
  code === 45 || // -
  code === 95; // _
const isSpace = (code: number) =>
  code === 32 || code === 9 || code === 10 || code === 13;

/**
 * Attributes whose name is the test id: `<button data-test-save>`, `data-test-item={{@id}}`.
 * Each is reported as `name=value`, in the notation `NAMED` in kinds.ts describes.
 */
function namedAttributes(
  text: string,
  configured: Set<string>,
  evaluate: ExpressionEvaluator,
  add: (value: string, offset: number) => void,
) {
  for (
    let at = text.indexOf(NAMED);
    at !== -1;
    at = text.indexOf(NAMED, at + NAMED.length)
  ) {
    // On a tag an attribute follows whitespace; `:data-test-x` is Vue binding one
    const bound = text.charCodeAt(at - 1) === 58;
    if (!isSpace(text.charCodeAt(at - (bound ? 2 : 1)))) continue;
    let end = at + NAMED.length;
    while (isAttributeNameCode(text.charCodeAt(end))) end++;
    const name = text.slice(at, end);
    if (name.length === NAMED.length || configured.has(name.toLowerCase())) {
      continue;
    }
    if (text[end] !== "=") {
      // Something else that happens to follow the name: prose, not markup
      const next = text.charCodeAt(end);
      if (!bound && (isSpace(next) || next === 62 || next === 47)) {
        add(`${name}=`, at);
      }
      continue;
    }
    const open = text[end + 1];
    if (open === '"' || open === "'") {
      const close = text.indexOf(open, end + 2);
      if (close === -1) continue;
      const value = text.slice(end + 2, close);
      if (value.includes("\n")) continue;
      if (bound)
        for (const result of evaluate(value)) add(`${name}=${result}`, at);
      else add(`${name}=${value}`, at);
    } else if (open === "{" && text[end + 2] !== "{") {
      // JSX, Svelte and Astro: data-test-item={id}
      const expression = readBraces(text, end + 1);
      if (expression === undefined) continue;
      for (const result of evaluate(expression)) add(`${name}=${result}`, at);
    } else if (open === "{" || open === "$") {
      add(`${name}=${WILD}`, at); // Handlebars {{...}}, Lit ${...}
    } else {
      const value = /^[^\s"'=<>`{}]+/.exec(text.slice(end + 1, end + 200))?.[0];
      if (value) add(`${name}=${value}`, at);
    }
  }
}

/** Reads the `{ ... }` of a JSX attribute starting at the opening brace. */
function readBraces(text: string, index: number): string | undefined {
  let depth = 0;
  for (let i = index; i < text.length && i < index + 2000; i++) {
    const ch = text[i];
    if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return text.slice(index + 1, i);
  }
  return undefined;
}

export function extractSource(
  text: string,
  matchers: SourceMatchers,
  makeEvaluator: EvaluatorFactory,
  /** Plain script file (not markup), where `name = 'value'` lines are class fields. */
  isScript = false,
  kindScan?: KindScan,
): SourceFacts {
  const exact = new Map<string, number>();
  const patterns = new Map<string, number>();
  const quiet = new Set<string>();
  const hasIgnores = text.includes(IGNORE_MARKER);
  const vacuous = new Set<string>();
  const loose = new Set<string>();
  const loosePatterns = new Set<string>();
  const kinds = new Set<string>();
  const kindEmit = {
    add(value: string) {
      if (!value.includes(WILD) || hasAnchor(bare(value))) kinds.add(value);
    },
    loose(value: string) {
      if (!value.includes(WILD)) loose.add(value);
      else if (hasAnchor(bare(value))) loosePatterns.add(value);
    },
  };

  if (kindScan?.style) {
    extractKinds(text, kindScan.options, kindScan, () => [], kindEmit);
    return {
      exact: [],
      patterns: [],
      quiet: [],
      vacuous: [],
      loose: [...loose],
      loosePatterns: [...loosePatterns],
    };
  }

  let lineStarts: number[] | undefined;
  const lineOf = (offset: number) => {
    if (!lineStarts) {
      lineStarts = [0];
      for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1))
        lineStarts.push(i + 1);
    }
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (lineStarts[mid]! <= offset) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  };

  const addAttribute = (raw: string, offset: number) => {
    // Interpolation inside an attribute: `row-{{ id }}` in Angular and Ember, `row-{id}` in
    // Svelte, `row-${id}` in a Lit template
    const value = fillHoles(raw);
    if (!value || isPureWildcard(value)) return; // fully dynamic: nothing to learn here
    if (!value.includes(WILD)) {
      if (!exact.has(value)) exact.set(value, lineOf(offset));
    } else if (hasAnchor(value)) {
      if (!patterns.has(value)) patterns.set(value, lineOf(offset));
    } else {
      vacuous.add(value);
      return;
    }
    if (hasIgnores) {
      // The marker on the attribute's line, or the line above it
      const line = lineOf(offset);
      const from = lineStarts![Math.max(0, line - 2)]!;
      const to = lineStarts![line] ?? text.length;
      if (text.slice(from, to).includes(IGNORE_MARKER)) quiet.add(value);
    }
  };

  for (const match of text.matchAll(matchers.staticAttr)) {
    addAttribute(match[1] ?? match[2] ?? "", match.index);
  }
  // Only built when the file has an expression to evaluate
  let evaluator: ExpressionEvaluator | undefined;
  const evaluate: ExpressionEvaluator = (expression) => {
    evaluator ??= makeEvaluator(stringConstants(text, isScript));
    return evaluator(expression);
  };

  for (const match of text.matchAll(matchers.boundAttr)) {
    for (const value of evaluate(match[1] ?? match[2] ?? ""))
      addAttribute(value, match.index);
  }
  for (const match of text.matchAll(matchers.jsxAttr)) {
    const expression = readBraces(text, match.index + match[0].length - 1);
    if (expression === undefined) continue;
    for (const value of evaluate(expression)) addAttribute(value, match.index);
  }
  for (const match of text.matchAll(matchers.angularBound)) {
    for (const value of evaluate(match[1] ?? match[2] ?? ""))
      addAttribute(value, match.index);
  }
  for (const match of text.matchAll(matchers.angularStatic)) {
    addAttribute(match[1] ?? match[2] ?? "", match.index);
  }
  for (const match of text.matchAll(matchers.hostBinding)) {
    const literal = readLiteral(text, match.index + match[0].length);
    if (literal) addAttribute(literal.value, match.index);
  }
  for (const match of text.matchAll(matchers.objectKey)) {
    const literal = readLiteral(text, match.index + match[0].length);
    if (literal) addAttribute(literal.value, match.index);
  }
  if (/setAttribute\(|\.attr\(|\.prop\(|\.dataset\./.test(text)) {
    for (const match of text.matchAll(matchers.setAttribute)) {
      const literal = readLiteral(text, match.index + match[0].length);
      if (literal) addAttribute(literal.value, match.index);
    }
  }

  if (text.includes(NAMED)) {
    namedAttributes(text, matchers.configured, evaluate, addAttribute);
  }

  for (const match of text.matchAll(/(['"])([A-Za-z0-9][\w-]{0,79})\1/g)) {
    loose.add(match[2]!);
  }
  for (const match of text.matchAll(/`([^`\n]{1,200})`/g)) {
    const pattern = templateToPattern(match[1]!);
    if (!LOOSE_TOKEN.test(pattern) || isPureWildcard(pattern)) continue;
    if (!pattern.includes(WILD)) loose.add(pattern);
    else if (hasAnchor(pattern)) loosePatterns.add(pattern);
  }

  if (kindScan)
    extractKinds(text, kindScan.options, kindScan, evaluate, kindEmit);

  return {
    exact: [...exact],
    patterns: [...patterns],
    quiet: [...quiet],
    vacuous: [...vacuous],
    loose: [...loose],
    loosePatterns: [...loosePatterns],
    ...(kinds.size && { kinds: [...kinds] }),
  };
}
