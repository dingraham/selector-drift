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
import { sourceWithoutComments, textWithoutComments } from "./comments.js";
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
  /**
   * Test attributes bound to something the file imports (`data-testid={IDS.save}`), as
   * [expression, line]: what they render is known once the import is followed.
   */
  open?: [string, number][];
  /** The imports those expressions use: local name -> [module, imported name]. */
  imports?: Record<string, [string, string]>;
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
  /** Server-side code, which renders nothing itself but declares the fields of forms. */
  forms?: "python" | "php";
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
  /** `data-test=save`, as HTML allows a value without spaces to be written. */
  unquotedAttr: RegExp | undefined;
  /**
   * The configured names in any casing, and how each is spelt in the config. HTML takes
   * `data-testId` for `data-testid`, so they are read as the same.
   */
  anyCase: RegExp | undefined;
  spelling: Map<string, string>;
  /** The configured attribute names, in lower case. */
  configured: Set<string>;
  /** Whether attributes named after their element (`data-test-save`) are read. */
  shorthand: boolean;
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

export function sourceMatchers(
  attributes: string[],
  shorthand = true,
): SourceMatchers {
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
  // Only a name with a hyphen in it can be told from a variable when it stands unquoted, or
  // is written in another casing
  const hyphenated = attributes.filter((name) => name.includes("-"));
  return {
    shorthand,
    configured: new Set(attributes.map((name) => name.toLowerCase())),
    spelling: new Map(hyphenated.map((name) => [name.toLowerCase(), name])),
    anyCase: hyphenated.length
      ? new RegExp(namesPattern(hyphenated), "gi")
      : undefined,
    // data-test=save, data-test=row-{{id}}, data-test=row-${id}
    unquotedAttr: hyphenated.length
      ? new RegExp(
          `(?<![\\w:@#.\\-\\[$])(?:${namesPattern(hyphenated)})=((?:[^\\s"'=<>\`{}$]|\\$\\{[^}\\n]*\\}|\\{\\{[^}\\n]*\\}\\}|\\$(?!\\{))+)`,
          "g",
        )
      : undefined,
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
    // { 'data-test': value } / { dataTest: value }, and ['data-test' => value] in PHP and Ruby
    objectKey: new RegExp(
      `(?:(['"])(?:${quoted})\\1\\s*(?::|=>)|(?<![\\w$.\\-])(?:${bare})\\s*:)\\s*(?=['"\`])`,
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

/** A test id may be written with dots and colons: `user.name`, `form:submit`. */
const LOOSE_TOKEN = /^[A-Za-z0-9\uE000][\w\uE000.:-]*$/;
const LOOSE_STRING = /(['"])([A-Za-z0-9][\w.:-]{0,79})\1/g;

/**
 * Attributes whose value is never handed on to become a test id: what they hold is a keyword
 * of HTML (`type="submit"`), a class, an address, or code (`@click="save"`, `v-if="open"`,
 * `[disabled]="saving"`). A string written straight onto one of them is no sign that the app
 * renders a test attribute of that value. Everything else may be a prop that is passed down.
 */
const NOT_PASSED_ON =
  /^(?:[:@#*([]|v-|(?:class|classname|style|href|src|type|rel|target|method|role|lang|charset|tabindex)$)/i;

/** The name of the attribute a value at `quote` is written straight onto: `name="value"`. */
function attributeBefore(text: string, quote: number): string | undefined {
  if (text.charCodeAt(quote - 1) !== 61) return undefined; // =
  let start = quote - 1;
  while (start > 0) {
    const code = text.charCodeAt(start - 1);
    // What a name is made of, with the marks Vue and Angular put around it
    if (isAttributeNameCode(code) || ":@#.*()[]".includes(text[start - 1]!)) {
      start--;
    } else {
      break;
    }
  }
  return start < quote - 1 ? text.slice(start, quote - 1) : undefined;
}

const IMPORT =
  /\bimport\s+(?:type\s+)?([^'"`;=()]+?)\s+from\s*(['"])([^'"\n]+)\2/g;
const IDENTIFIER = /(?<![.\w$])[A-Za-z_$][\w$]*/g;

/** What a file imports under which name: local name -> [module, imported name]. */
function importsOf(text: string): Record<string, [string, string]> {
  const imports: Record<string, [string, string]> = Object.create(null);
  for (const match of text.matchAll(IMPORT)) {
    const clause = match[1]!;
    const specifier = match[3]!;
    const named = /\{([^}]*)\}/.exec(clause);
    for (const part of named?.[1]!.split(",") ?? []) {
      const name = /^\s*(?:type\s+)?([\w$]+)(?:\s+as\s+([\w$]+))?\s*$/.exec(
        part,
      );
      if (name) imports[name[2] ?? name[1]!] = [specifier, name[1]!];
    }
    const namespace = /\*\s+as\s+([\w$]+)/.exec(clause);
    if (namespace) imports[namespace[1]!] = [specifier, "*"];
    const byDefault = /^\s*([\w$]+)\s*(?:,|$)/.exec(clause);
    if (byDefault) imports[byDefault[1]!] = [specifier, "default"];
  }
  return imports;
}

/**
 * Attributes handed over by a helper: `<button {...testId('save')}>` in JSX and Svelte,
 * `v-bind="testId('save')"` in Vue.
 */
const SPREAD_CALL =
  /\{\s*\.\.\.\s*([A-Za-z_$][\w$.]*\s*\([^{}()]*\))\s*\}|\bv-bind\s*=\s*"([A-Za-z_$][\w$.]*\s*\([^"()]*\))"/g;

/** One whole `${...}`: a Lit template binding the attribute to an expression. */
const WHOLE_HOLE = /^\$\{([^{}]*)\}$/;

/** A line that holds a comment and nothing else, in any of the languages read here. */
const COMMENT_ONLY = /^\s*(?:<!--|\/\/|\/\*|\*|\{\s*\/\*|\{\{!|\{#|<%#|@\*|#)/;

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

/** What comes before an attribute's name when it isn't written on a tag: `'`, `.`, `:`, `(`. */
const CARRIES_A_NAME = /['"`.:(,]/;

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
    let end = at + NAMED.length;
    while (isAttributeNameCode(text.charCodeAt(end))) end++;
    const name = text.slice(at, end);
    if (name.length === NAMED.length || configured.has(name.toLowerCase())) {
      continue;
    }
    // On a tag an attribute follows whitespace; `:data-test-x` is Vue binding one
    const bound = text.charCodeAt(at - 1) === 58;
    if (!isSpace(text.charCodeAt(at - (bound ? 2 : 1)))) {
      // Named some other way: a key of a props object, `[attr.data-test-x]`,
      // `v-bind:data-test-x`, `setAttribute('data-test-x', ...)`, `button(data-test-x)` in
      // Pug. The element has the attribute; what it is set to is not read
      if (CARRIES_A_NAME.test(text[at - 1] ?? "")) add(`${name}=${WILD}`, at);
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
  original: string,
  matchers: SourceMatchers,
  makeEvaluator: EvaluatorFactory,
  /** Plain script file (not markup), where `name = 'value'` lines are class fields. */
  isScript = false,
  kindScan?: KindScan,
  /** The file's path: what counts as a comment depends on the language. */
  file = "",
): SourceFacts {
  const exact = new Map<string, number>();
  const patterns = new Map<string, number>();
  const quiet = new Set<string>();
  // Markers are comments, so they are looked for before the comments go
  const hasIgnores = original.includes(IGNORE_MARKER);
  // What is commented out is not rendered. Offsets and lines stay where they were
  let text = kindScan?.style
    ? original
    : file.endsWith(".py")
      ? textWithoutComments(original, "python")
      : sourceWithoutComments(original, file);
  if (matchers.anyCase) {
    text = text.replace(matchers.anyCase, (name) =>
      matchers.spelling.has(name)
        ? name
        : (matchers.spelling.get(name.toLowerCase()) ?? name),
    );
  }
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
    if (hasIgnores && hasMarker(offset)) quiet.add(value);
  };

  /** The text of a line, comments included. */
  const lineText = (line: number) =>
    original.slice(
      lineStarts![line - 1]!,
      lineStarts![line] ?? original.length,
    );
  const marksNext = (line: number) => {
    if (line < 1) return false;
    const above = lineText(line);
    return above.includes(IGNORE_MARKER) && COMMENT_ONLY.test(above);
  };
  /**
   * Is the attribute at `offset` marked `selector-drift-ignore`? The marker goes on the
   * attribute's own line, or on a line of its own above the attribute or above the tag the
   * attribute is written on. A marker at the end of some other line is about that line.
   */
  const hasMarker = (offset: number) => {
    const line = lineOf(offset);
    if (lineText(line).includes(IGNORE_MARKER) || marksNext(line - 1)) {
      return true;
    }
    // The tag may have opened lines above: `<button` / `  class="..."` / `  data-test="..."`
    for (
      let open = text.lastIndexOf("<", offset);
      open !== -1 && offset - open < 4000;
      open = text.lastIndexOf("<", open - 1)
    ) {
      if (!/[A-Za-z]/.test(text[open + 1] ?? "")) continue;
      const first = lineOf(open);
      return first < line && marksNext(first - 1);
    }
    return false;
  };

  /** Attributes whose value is one `${...}`, read once expressions can be evaluated. */
  const holes: [string, number][] = [];
  const addStatic = (value: string, offset: number) => {
    const hole = WHOLE_HOLE.exec(value);
    if (hole) holes.push([hole[1]!, offset]);
    else addAttribute(value, offset);
  };
  for (const match of text.matchAll(matchers.staticAttr)) {
    addStatic(match[1] ?? match[2] ?? "", match.index);
  }
  if (matchers.unquotedAttr) {
    for (const match of text.matchAll(matchers.unquotedAttr)) {
      // `<input data-test=save/>`: the slash closes the tag
      const end = match.index + match[0].length;
      const value =
        match[1]!.endsWith("/") && text[end] === ">"
          ? match[1]!.slice(0, -1)
          : match[1]!;
      addStatic(value, match.index);
    }
  }
  // Only built when the file has an expression to evaluate
  let evaluator: ExpressionEvaluator | undefined;
  const evaluate: ExpressionEvaluator = (expression) => {
    evaluator ??= makeEvaluator(stringConstants(text, isScript));
    return evaluator(expression);
  };

  // An expression that uses something the file imports can only be worked out once the
  // import is followed: it is kept, with the imports it needs, for the link step
  let imported: Record<string, [string, string]> | undefined;
  const open = new Map<string, number>();
  const needed: Record<string, [string, string]> = Object.create(null);
  const bound = (expression: string, offset: number) => {
    let known = true;
    for (const value of evaluate(expression)) {
      addAttribute(value, offset);
      known &&= !value.includes(WILD);
    }
    if (known || open.has(expression) || !text.includes("import")) return;
    imported ??= importsOf(text);
    let uses = false;
    for (const [name] of expression.matchAll(IDENTIFIER)) {
      const from = imported[name];
      if (from) {
        needed[name] = from;
        uses = true;
      }
    }
    if (uses) open.set(expression, lineOf(offset));
  };

  for (const [expression, offset] of holes) bound(expression, offset);
  // What a helper hands over is only known where the helper is declared
  if (text.includes("...") || text.includes("v-bind=")) {
    for (const match of text.matchAll(SPREAD_CALL)) {
      const call = match[1] ?? match[2]!;
      imported ??= importsOf(text);
      const from = imported[/^[\w$]+/.exec(call)![0]];
      if (!from) continue;
      for (const [name] of call.matchAll(IDENTIFIER)) {
        if (imported[name]) needed[name] = imported[name];
      }
      for (const attribute of matchers.configured) {
        const expression = `(${call})[${JSON.stringify(attribute)}]`;
        if (!open.has(expression)) open.set(expression, lineOf(match.index));
      }
    }
  }
  for (const match of text.matchAll(matchers.boundAttr)) {
    bound(match[1] ?? match[2] ?? "", match.index);
  }
  for (const match of text.matchAll(matchers.jsxAttr)) {
    const expression = readBraces(text, match.index + match[0].length - 1);
    if (expression === undefined) continue;
    bound(expression, match.index);
  }
  for (const match of text.matchAll(matchers.angularBound)) {
    bound(match[1] ?? match[2] ?? "", match.index);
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

  if (matchers.shorthand && text.includes(NAMED)) {
    namedAttributes(text, matchers.configured, evaluate, addAttribute);
  }

  for (const match of text.matchAll(LOOSE_STRING)) {
    const attribute = attributeBefore(text, match.index);
    if (attribute !== undefined && NOT_PASSED_ON.test(attribute)) continue;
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
    ...(open.size && { open: [...open], imports: needed }),
  };
}
