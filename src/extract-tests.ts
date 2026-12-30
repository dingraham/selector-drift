/**
 * Test-file extraction: turns one parsed test file into JSON facts, looking at nothing but
 * that file. Cross-file resolution happens later, in link.ts.
 *
 * Phase A (`analyze`) collects module-scope declarations, imports, raw attribute selectors
 * (`'[data-test="x"]'`) and the helper functions that wrap them.
 * Phase B (`extractCalls`) collects calls to known helpers; it runs once the helper names
 * from every file are known.
 */
import type { CssMatchers } from "./css.js";
import type { SourceFacts } from "./extract-source.js";
import {
  queriesOf,
  queryOfProperty,
  startOf,
  TOUCHES_A_PAGE,
  worthKeeping,
  type Query,
} from "./sinks.js";
import {
  COMMONJS,
  DYN,
  WILD,
  alt,
  cat,
  collapse,
  isPureWildcard,
  type ModuleFacts,
  type Param,
  type Sym,
} from "./sym.js";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Node = any;

/**
 * What a use site asks for: a string holding a test-attribute selector, an argument of a
 * call that takes a selector, or a call to a selector helper.
 */
export type Body =
  | { css: Sym }
  /**
   * An argument of a selector-taking call. `as` says how to read it (see sinks.ts); `on` is
   * the attribute it is a value of, when another argument names that.
   */
  | { q: Sym; as: string; on?: Sym }
  /** Values already known (read from a file we don't parse). */
  | { v: string[] }
  /**
   * m: 0 = bare call `el()`, 1 = method call `page.el()`, 2 = Cypress chain `cy.el()`.
   * For a method call, `o` is what it is called on, when that is simple enough to follow, and
   * `r` the name it is called on (`billing` in `billing.field()`, `page` in `this.page.field()`).
   */
  | { h: string; a: Sym[]; m: 0 | 1 | 2; o?: Sym; r?: string };

export interface Use {
  /** line, column (1-based) and source snippet */
  l: number;
  c: number;
  t: string;
  b: Body;
}

/** A function that forwards one of its parameters into a selector. */
export interface HelperDef {
  n: string;
  ps: Param[];
  /** How many leading parameters call sites don't pass (Cypress `prevSubject`). */
  off: number;
  st: "bare" | "member" | "command";
  /** Declared at module scope (importable) rather than inside another function. */
  top: boolean;
  /** Identifies the function, so several uses inside one function count as one helper. */
  id: number;
  /** For a method: the class or object it belongs to, when that is declared at module scope. */
  own?: string;
  b: Body;
}

/**
 * A helper registered under another name than the function has:
 * `Cypress.Commands.add('getByTest', getByTestId)`.
 */
export interface HelperAlias {
  n: string;
  /** The function, as it is called in this file. */
  f: string;
  off: number;
  st: "member" | "command";
}

export interface TestFacts extends ModuleFacts {
  uses: Use[];
  defs: HelperDef[];
  /** Names this file calls with arguments; a cheap filter for phase B. */
  callees: string[];
  /** Names of methods and function-valued properties declared here. */
  methods: string[];
  /** The same, by the class or object that holds them, for those declared at module scope. */
  owned?: Record<string, string[]>;
  aliases?: HelperAlias[];
  /** The file could not be parsed: [line, message]. Nothing in it was checked. */
  broken?: [number, string];
  /** Helper names phase B has already looked for in this file. */
  scanned: string[];
  calls: Use[];
  wdefs: HelperDef[];
  /**
   * Text this file puts into the page itself: what it types into fields, and what it also
   * holds as data (a mocked response, the markup of a component test). In lower case.
   */
  typed?: string[];
  /** What the file's own markup renders, for tests that mount components inline. */
  own?: SourceFacts;
}

export interface Parsed {
  program: Node;
  text: string;
  lineStarts: number[];
  calls: Node[];
  /** Object properties that hold a selector: `{ selector: '#menu' }`. */
  held: { node: Node; query: Query }[];
  /**
   * Where `selector-drift-ignore` comments apply: `lines` holds the lines a comment shares
   * with code, `below` the first line of code under a comment that stands on its own.
   */
  ignores: { lines: Set<number>; below: Set<number> } | undefined;
  /** Set when the file could not be parsed: [line, message]. */
  broken?: [number, string];
}

/** A comment, as the parser reports it. */
export interface Comment {
  value: string;
  start: number;
  end: number;
}

export const IGNORE_MARKER = "selector-drift-ignore";

const ITERATORS = new Set([
  "forEach",
  "map",
  "filter",
  "some",
  "every",
  "find",
  "flatMap",
]);

/**
 * Framework method names that are never auto-detected as helper methods, so a page object
 * with a `get(name)` method can't turn every `x.get(...)` into a selector check.
 */
const RESERVED = new Set([
  "get",
  "find",
  "contains",
  "within",
  "click",
  "type",
  "should",
  "and",
  "then",
  "each",
  "wrap",
  "visit",
  "request",
  "intercept",
  "filter",
  "children",
  "parent",
  "parents",
  "closest",
  "eq",
  "first",
  "last",
  "not",
  "select",
  "check",
  "uncheck",
  "clear",
  "its",
  "invoke",
  "as",
  "wait",
  "locator",
  "getByTestId",
  "getByRole",
  "getByText",
  "fill",
  "press",
  "waitForSelector",
  "querySelector",
  "querySelectorAll",
  "$",
  "$$",
  "findElement",
  "findElements",
  "expect",
  "it",
  "test",
  "describe",
  "context",
  "before",
  "after",
  "beforeEach",
  "afterEach",
]);

const SKIP_KEYS = new Set([
  "parent",
  "typeAnnotation",
  "typeParameters",
  "typeArguments",
  "returnType",
  "decorators",
  "implements",
]);

const isFunction = (node: Node) =>
  node.type === "ArrowFunctionExpression" ||
  node.type === "FunctionExpression" ||
  node.type === "FunctionDeclaration";

const keyName = (key: Node): string | undefined =>
  key?.type === "Identifier"
    ? key.name
    : key?.type === "Literal" &&
        (typeof key.value === "string" || typeof key.value === "number")
      ? String(key.value)
      : undefined;

/** Strips wrappers that don't change the value. */
function unwrap(node: Node): Node {
  while (
    node &&
    (node.type === "ParenthesizedExpression" ||
      node.type === "TSAsExpression" ||
      node.type === "TSSatisfiesExpression" ||
      node.type === "TSNonNullExpression" ||
      node.type === "TSTypeAssertion" ||
      node.type === "ChainExpression")
  ) {
    node = node.expression;
  }
  return node;
}

/**
 * Works out what each ignore comment covers. A comment after code covers that line. A comment
 * on a line of its own covers what starts on the next line of code, however many lines that
 * statement, property or argument runs over.
 */
function ignoresOf(
  text: string,
  comments: Comment[],
  lineStarts: number[],
): Parsed["ignores"] {
  if (!text.includes(IGNORE_MARKER)) return undefined;
  const lineOf = (offset: number) => lineAt(lineStarts, offset);
  const lineText = (line: number) =>
    text.slice(lineStarts[line - 1], lineStarts[line] ?? text.length);
  const alone = (comment: Comment) => {
    const first = lineOf(comment.start);
    const last = lineOf(comment.end);
    const before = text.slice(lineStarts[first - 1], comment.start);
    const after = text.slice(comment.end, lineStarts[last] ?? text.length);
    // `{/* ... */}` is how JSX writes a comment between elements
    return /^\s*\{?\s*$/.test(before) && /^\s*\}?\s*$/.test(after);
  };
  // Lines that hold nothing but a comment, so comments can be stacked
  const commentOnly = new Set<number>();
  for (const comment of comments) {
    if (!alone(comment)) continue;
    for (let line = lineOf(comment.start); line <= lineOf(comment.end); line++)
      commentOnly.add(line);
  }
  const lines = new Set<number>();
  const below = new Set<number>();
  for (const comment of comments) {
    if (!comment.value.includes(IGNORE_MARKER)) continue;
    const first = lineOf(comment.start);
    const last = lineOf(comment.end);
    if (!alone(comment)) {
      for (let line = first; line <= last; line++) lines.add(line);
      continue;
    }
    let next = last + 1;
    while (commentOnly.has(next)) next++;
    if (next <= lineStarts.length && lineText(next).trim()) below.add(next);
  }
  return lines.size || below.size ? { lines, below } : undefined;
}

function lineAt(starts: number[], offset: number): number {
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (starts[mid]! <= offset) low = mid;
    else high = mid - 1;
  }
  return low + 1;
}

/** Links every node to its parent and collects call expressions in one pass. */
export function prepare(
  program: Node,
  text: string,
  comments: Comment[] = [],
): Parsed {
  const calls: Node[] = [];
  const held: Parsed["held"] = [];
  const stack: Node[] = [program];
  while (stack.length) {
    const node = stack.pop();
    if (node.type === "CallExpression") calls.push(node);
    else if (node.type === "Property") {
      const query = queryOfProperty(node);
      if (query) held.push({ node, query });
    }
    for (const key in node) {
      if (SKIP_KEYS.has(key)) continue;
      const value = node[key];
      if (!value || typeof value !== "object") continue;
      if (Array.isArray(value)) {
        for (const child of value) {
          if (child && typeof child.type === "string") {
            child.parent = node;
            stack.push(child);
          }
        }
      } else if (typeof value.type === "string") {
        value.parent = node;
        stack.push(value);
      }
    }
  }
  const lineStarts = [0];
  for (let i = text.indexOf("\n"); i !== -1; i = text.indexOf("\n", i + 1))
    lineStarts.push(i + 1);
  return {
    program,
    text,
    lineStarts,
    calls,
    held,
    ignores: ignoresOf(text, comments, lineStarts),
  };
}

function position(parsed: Parsed, offset: number): { l: number; c: number } {
  const line = lineAt(parsed.lineStarts, offset);
  return { l: line, c: offset - parsed.lineStarts[line - 1]! + 1 };
}

const isStatement = (node: Node) =>
  /Statement$|Declaration$/.test(node.type) || node.type === "Program";

/** Does a `selector-drift-ignore` comment cover the use at `node`, reported at `start`? */
function isIgnored(parsed: Parsed, node: Node, start: number): boolean {
  const ignores = parsed.ignores;
  if (!ignores) return false;
  const lineOf = (offset: number) => lineAt(parsed.lineStarts, offset);
  const reported = lineOf(start);
  if (ignores.lines.has(reported) || ignores.lines.has(lineOf(node.start))) {
    return true;
  }
  if (!ignores.below.size) return false;
  if (ignores.below.has(reported)) return true;
  // The comment sits above the statement the use is part of, or above a line inside it
  for (let current = node; current; current = current.parent) {
    if (ignores.below.has(lineOf(current.start))) return true;
    if (isStatement(current)) break;
  }
  return false;
}

const snippet = (parsed: Parsed, start: number, end: number) => {
  const raw = parsed.text.slice(start, end).replace(/\s+/g, " ");
  return raw.length > 120 ? `${raw.slice(0, 117)}...` : raw;
};

// ---------------------------------------------------------------------------
// Lowering: AST expression -> Sym
// ---------------------------------------------------------------------------

interface LowerState {
  /** Functions whose parameters the expression reads. */
  fns: Set<Node>;
  /** Initializers being lowered, to stop `const a = b; const b = a` cycles. */
  active: Set<Node>;
}

const newState = (): LowerState => ({ fns: new Set(), active: new Set() });

const MAX_LOWER_DEPTH = 40;

/**
 * A regular expression as a wildcard pattern: `^row-\d+$` is `row-*`, `submit` is `*submit*`.
 * Whatever isn't plain text becomes a wildcard, so the pattern never claims more than the
 * expression does.
 */
export function regexToPattern(source: string, flags = ""): string {
  let out = "";
  // With `m` the anchors are those of a line, which says nothing about the whole value
  const lines = flags.includes("m");
  const anchoredStart = source.startsWith("^") && !lines;
  const anchoredEnd = source.endsWith("$") && !source.endsWith("\\$") && !lines;
  const end = anchoredEnd ? source.length - 1 : source.length;
  const skipTo = (from: number, open: string, close: string) => {
    let depth = 0;
    for (let i = from; i < end; i++) {
      if (source[i] === "\\") i++;
      else if (source[i] === open) depth++;
      else if (source[i] === close && --depth === 0) return i;
    }
    return end;
  };
  for (let i = anchoredStart ? 1 : 0; i < end; i++) {
    const ch = source[i]!;
    if (ch === "\\") {
      const next = source[++i] ?? "";
      // A character written as its code: \u00e9, \u{1F600}, \x41, \cJ
      const coded =
        next === "u" || next === "x" || next === "c"
          ? /^(?:u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|c[A-Za-z])/.exec(
              source.slice(i, i + 12),
            )
          : next === "k" || next === "p" || next === "P"
            ? /^(?:k<[^>]*>|[pP]\{[^}]*\})/.exec(source.slice(i, i + 80))
            : null;
      if (coded) i += coded[0].length - 1;
      out += /[A-Za-z0-9]/.test(next) ? WILD : next; // \d, \w, \s... or an escaped sign
    } else if (ch === "[") {
      i = skipTo(i, "[", "]");
      out += WILD;
    } else if (ch === "(") {
      i = skipTo(i, "(", ")");
      out += WILD;
    } else if (ch === "|") {
      return WILD; // either side on its own: nothing certain
    } else if (ch === "*" || ch === "+" || ch === "?" || ch === "{") {
      if (ch === "{") i = skipTo(i, "{", "}");
      out = out.slice(0, -1) + WILD; // the thing before it may repeat, or be missing
    } else if (ch === "." || ch === "^" || ch === "$") {
      out += WILD;
    } else {
      out += ch;
    }
  }
  return collapse(
    (anchoredStart ? "" : WILD) + out + (anchoredEnd ? "" : WILD),
  );
}

function lower(node: Node, st: LowerState, depth: number): Sym {
  if (!node || depth > MAX_LOWER_DEPTH) return DYN;
  switch (node.type) {
    case "Literal":
      if (typeof node.value === "string") return node.value;
      if (typeof node.value === "number") return String(node.value);
      // getByTestId(/^row-/): the pattern the expression stands for. Without case, no telling.
      if (node.regex && !node.regex.flags.includes("i")) {
        return {
          k: "re",
          p: regexToPattern(node.regex.pattern, node.regex.flags),
        };
      }
      return DYN;
    case "TemplateLiteral": {
      const parts: Sym[] = [];
      node.quasis.forEach((quasi: Node, index: number) => {
        parts.push(quasi.value.cooked ?? quasi.value.raw ?? "");
        const expression = node.expressions[index];
        if (expression) parts.push(lower(expression, st, depth + 1));
      });
      return cat(parts);
    }
    case "BinaryExpression": {
      if (node.operator !== "+") return DYN;
      const left = lower(node.left, st, depth + 1);
      const right = lower(node.right, st, depth + 1);
      // `i + 1` is a sum; `'row-' + i` is text. Which one `a + b` is depends on the values.
      return isText(node.left) || isText(node.right)
        ? cat([left, right])
        : { k: "add", l: left, r: right };
    }
    case "LogicalExpression":
      if (node.operator === "&&") return lower(node.right, st, depth + 1);
      return alt([
        lower(node.left, st, depth + 1),
        lower(node.right, st, depth + 1),
      ]);
    case "ConditionalExpression":
      return alt([
        lower(node.consequent, st, depth + 1),
        lower(node.alternate, st, depth + 1),
      ]);
    case "ParenthesizedExpression":
    case "TSAsExpression":
    case "TSSatisfiesExpression":
    case "TSNonNullExpression":
    case "TSTypeAssertion":
    case "ChainExpression":
      return lower(node.expression, st, depth + 1);
    case "AwaitExpression":
      return lower(node.argument, st, depth + 1);
    case "ArrayExpression": {
      const items: Node[] = node.elements.filter(Boolean);
      if (!items.length) return DYN;
      const lowered = items.map((element) =>
        lower(
          element.type === "SpreadElement" ? element.argument : element,
          st,
          depth + 1,
        ),
      );
      // With something spread into it, where each item sits is no longer known
      return items.some((element) => element.type === "SpreadElement")
        ? alt(lowered)
        : { k: "arr", e: lowered };
    }
    case "ObjectExpression": {
      const props: Record<string, Sym> = {};
      const spreads: Sym[] = [];
      for (const prop of node.properties) {
        if (prop.type === "SpreadElement") {
          spreads.push(lower(prop.argument, st, depth + 1));
          continue;
        }
        if (prop.type !== "Property" || prop.computed) continue;
        const name = keyName(prop.key);
        if (name !== undefined) props[name] = lower(prop.value, st, depth + 1);
      }
      return spreads.length
        ? { k: "obj", ps: props, sp: spreads }
        : { k: "obj", ps: props };
    }
    case "NewExpression":
      return { k: "new", c: lower(node.callee, st, depth + 1) };
    case "ArrowFunctionExpression":
    case "FunctionExpression":
      return lowerFunction(node, st, depth + 1);
    case "Identifier":
      return lowerIdentifier(node, st, depth + 1);
    case "MemberExpression": {
      if (node.object.type === "ThisExpression") {
        return node.computed ? DYN : lowerThis(node, st, depth + 1);
      }
      const object = lower(node.object, st, depth + 1);
      if (!node.computed) return { k: "mem", o: object, p: node.property.name };
      const key = unwrap(node.property);
      return {
        k: "mem",
        o: object,
        p:
          key.type === "Literal" &&
          (typeof key.value === "string" ||
            (typeof key.value === "number" && Number.isInteger(key.value)))
            ? String(key.value)
            : "*",
      };
    }
    case "CallExpression": {
      const callee = unwrap(node.callee);
      const members = objectMembers(node);
      if (members === "values") {
        return { k: "mem", o: lower(node.arguments[0], st, depth + 1), p: "*" };
      }
      if (members === "keys") return keysOf(node.arguments[0]);
      // Object.freeze({ ... }) is the object it is given
      if (members === "freeze" || members === "seal") {
        return lower(node.arguments[0], st, depth + 1);
      }
      return {
        k: "call",
        f: lower(callee, st, depth + 1),
        a: node.arguments.map((arg: Node) =>
          arg.type === "SpreadElement" ? DYN : lower(arg, st, depth + 1),
        ),
      };
    }
    default:
      return DYN;
  }
}

function lowerParam(raw: Node, st: LowerState, depth: number): Param {
  let param = raw.type === "TSParameterProperty" ? raw.parameter : raw;
  let def: Sym | undefined;
  if (param.type === "AssignmentPattern") {
    def = lower(param.right, st, depth + 1);
    param = param.left;
  }
  if (param.type === "Identifier")
    return def === undefined ? { n: param.name } : { n: param.name, d: def };
  if (param.type === "ObjectPattern") {
    const pat: { k: string; n: string; d?: Sym }[] = [];
    for (const prop of param.properties) {
      if (prop.type !== "Property" || prop.computed) continue;
      const key = keyName(prop.key);
      let value = prop.value;
      let propDef: Sym | undefined;
      if (value.type === "AssignmentPattern") {
        propDef = lower(value.right, st, depth + 1);
        value = value.left;
      }
      if (key === undefined || value.type !== "Identifier") continue;
      pat.push(
        propDef === undefined
          ? { k: key, n: value.name }
          : { k: key, n: value.name, d: propDef },
      );
    }
    return { pat };
  }
  return null;
}

function returnExpressions(body: Node): Node[] {
  const found: Node[] = [];
  const visit = (node: Node) => {
    if (node.type === "ReturnStatement") {
      if (node.argument) found.push(node.argument);
      return;
    }
    if (isFunction(node)) return; // nested functions' returns aren't ours
    for (const key in node) {
      if (SKIP_KEYS.has(key)) continue;
      const value = node[key];
      if (!value || typeof value !== "object") continue;
      if (Array.isArray(value)) {
        for (const child of value)
          if (child && typeof child.type === "string") visit(child);
      } else if (typeof value.type === "string") {
        visit(value);
      }
    }
  };
  visit(body);
  return found;
}

function lowerFunction(fn: Node, st: LowerState, depth: number): Sym {
  if (!fn.body) return DYN;
  const params = fn.params.map((param: Node) => lowerParam(param, st, depth));
  const body =
    fn.body.type === "BlockStatement"
      ? alt(
          returnExpressions(fn.body).map((expression) =>
            lower(expression, st, depth + 1),
          ),
        )
      : lower(fn.body, st, depth + 1);
  return { k: "fn", ps: params, b: body };
}

/** Does this binding pattern introduce `name`? */
function bindsName(pattern: Node, name: string): boolean {
  if (!pattern) return false;
  switch (pattern.type) {
    case "Identifier":
      return pattern.name === name;
    case "AssignmentPattern":
      return bindsName(pattern.left, name);
    case "RestElement":
      return bindsName(pattern.argument, name);
    case "ArrayPattern":
      return pattern.elements.some((element: Node) => bindsName(element, name));
    case "ObjectPattern":
      return pattern.properties.some((prop: Node) =>
        bindsName(prop.type === "Property" ? prop.value : prop, name),
      );
    case "TSParameterProperty":
      return bindsName(pattern.parameter, name);
    default:
      return false;
  }
}

/** For `{ key: name }` patterns, the key that `name` is read from. */
function patternKey(pattern: Node, name: string): string | undefined {
  if (pattern.type !== "ObjectPattern") return undefined;
  for (const prop of pattern.properties) {
    if (prop.type !== "Property" || prop.computed) continue;
    const value =
      prop.value.type === "AssignmentPattern" ? prop.value.left : prop.value;
    if (value.type === "Identifier" && value.name === name)
      return keyName(prop.key);
  }
  return undefined;
}

/**
 * `Object.keys(x)`, `Object.values(x)` or `Object.entries(x)`: which of them. Also
 * `Object.freeze(x)` and `Object.seal(x)`, which hand back what they are given.
 */
function objectMembers(node: Node): string | undefined {
  const call = unwrap(node);
  if (call?.type !== "CallExpression" || call.arguments.length !== 1) {
    return undefined;
  }
  const callee = unwrap(call.callee);
  return callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.object.type === "Identifier" &&
    callee.object.name === "Object" &&
    /^(?:keys|values|entries|freeze|seal)$/.test(callee.property.name)
    ? callee.property.name
    : undefined;
}

/**
 * The expression a name was declared with, when that is in this file: `const x = [...]`.
 * The name itself when something nearer binds it another way: a parameter, the variable of a
 * loop, a destructured local. A `const` of the same name further out is then someone else's.
 */
function declared(node: Node): Node {
  const id = unwrap(node);
  if (id?.type !== "Identifier") return id;
  const name: string = id.name;
  for (let scope = id.parent; scope; scope = scope.parent) {
    const statements =
      scope.type === "Program" ||
      scope.type === "BlockStatement" ||
      scope.type === "StaticBlock" ||
      scope.type === "TSModuleBlock"
        ? scope.body
        : scope.type === "SwitchCase"
          ? scope.consequent
          : undefined;
    for (const raw of statements ?? []) {
      const statement =
        raw.type === "ExportNamedDeclaration" && raw.declaration
          ? raw.declaration
          : raw;
      if (statement.type === "VariableDeclaration") {
        for (const decl of statement.declarations) {
          if (!bindsName(decl.id, name)) continue;
          return decl.id.type === "Identifier" &&
            decl.init &&
            statement.kind === "const"
            ? unwrap(decl.init)
            : id;
        }
      } else if (
        (statement.type === "FunctionDeclaration" ||
          statement.type === "ClassDeclaration") &&
        statement.id?.name === name
      ) {
        return id;
      }
    }
    if (isFunction(scope)) {
      if (scope.params.some((param: Node) => bindsName(param, name))) return id;
    } else if (
      (scope.type === "ForOfStatement" || scope.type === "ForInStatement") &&
      scope.left.type === "VariableDeclaration" &&
      bindsName(scope.left.declarations[0]?.id, name)
    ) {
      return id;
    } else if (
      scope.type === "ForStatement" &&
      scope.init?.type === "VariableDeclaration" &&
      scope.init.declarations.some((decl: Node) => bindsName(decl.id, name))
    ) {
      return id;
    } else if (scope.type === "CatchClause" && bindsName(scope.param, name)) {
      return id;
    }
  }
  return id;
}

/** The property names of an object that is written out in this file. */
function keysOf(node: Node): Sym {
  const object = declared(node);
  if (object?.type !== "ObjectExpression") return DYN;
  const keys: string[] = [];
  for (const prop of object.properties) {
    const key =
      prop.type === "Property" && !prop.computed
        ? keyName(prop.key)
        : undefined;
    if (key === undefined) return DYN;
    keys.push(key);
  }
  return keys.length ? { k: "arr", e: keys } : DYN;
}

/** Is the value of this expression text for certain, so that `+` joins it to the other side? */
function isText(node: Node): boolean {
  const inner = unwrap(node);
  if (!inner) return false;
  if (inner.type === "TemplateLiteral") return true;
  if (inner.type === "Literal") return typeof inner.value === "string";
  return (
    inner.type === "BinaryExpression" &&
    inner.operator === "+" &&
    (isText(inner.left) || isText(inner.right))
  );
}

/** The class or object literal a `this` at `node` belongs to. */
function thisHolder(node: Node): Node | undefined {
  for (let scope = node.parent; scope; scope = scope.parent) {
    if (
      scope.type === "PropertyDefinition" ||
      scope.type === "StaticBlock" ||
      scope.type === "MethodDefinition"
    ) {
      return scope.parent?.type === "ClassBody" ? scope.parent : undefined;
    }
    // An arrow function has the `this` of what is around it
    if (
      scope.type === "FunctionExpression" ||
      scope.type === "FunctionDeclaration"
    ) {
      const holder = scope.parent;
      if (holder?.type === "MethodDefinition") continue;
      return holder?.type === "Property" &&
        holder.parent?.type === "ObjectExpression"
        ? holder.parent
        : undefined;
    }
  }
  return undefined;
}

/**
 * What `this.name` is set to: the value of a field or a property, a method, or what the
 * constructor assigns.
 */
function thisValue(node: Node): { value: Node; method: boolean } | undefined {
  const name: string = node.property.name;
  const holder = thisHolder(node);
  if (!holder) return undefined;
  if (holder.type === "ObjectExpression") {
    const prop = holder.properties.find(
      (candidate: Node) =>
        candidate.type === "Property" &&
        !candidate.computed &&
        keyName(candidate.key) === name,
    );
    return prop && { value: prop.value, method: false };
  }
  let builder: Node | undefined;
  for (const member of holder.body) {
    if (member.computed) continue;
    if (member.type === "MethodDefinition" && member.kind === "constructor") {
      builder = member.value;
    } else if (keyName(member.key) === name) {
      if (member.type === "PropertyDefinition" && member.value) {
        return { value: member.value, method: false };
      }
      if (member.type === "MethodDefinition" && member.kind === "method") {
        return member.value?.body
          ? { value: member.value, method: true }
          : undefined;
      }
    }
  }
  // constructor() { this.name = ... }
  for (const statement of builder?.body?.body ?? []) {
    const assignment =
      statement.type === "ExpressionStatement"
        ? statement.expression
        : undefined;
    const target = assignment?.left;
    if (
      assignment?.type === "AssignmentExpression" &&
      assignment.operator === "=" &&
      target.type === "MemberExpression" &&
      !target.computed &&
      target.object.type === "ThisExpression" &&
      target.property.name === name
    ) {
      return { value: assignment.right, method: false };
    }
  }
  return undefined;
}

function lowerThis(node: Node, st: LowerState, depth: number): Sym {
  const found = thisValue(node);
  if (!found) return DYN;
  return found.method
    ? lowerFunction(found.value, st, depth + 1)
    : guarded(found.value, st, depth);
}

/** The position `name` is bound at in `[a, b]`. */
function patternIndex(pattern: Node, name: string): number | undefined {
  if (pattern.type !== "ArrayPattern") return undefined;
  const index = pattern.elements.findIndex(
    (element: Node) => element?.type === "Identifier" && element.name === name,
  );
  return index === -1 ? undefined : index;
}

/**
 * What a loop goes over, as something whose items can be told apart. `Object.entries(x)` is
 * a list of `[key, value]` pairs when `x` is written out in this file.
 */
function collectionOf(collection: Node, st: LowerState, depth: number): Sym {
  if (objectMembers(collection) !== "entries") {
    return lower(collection, st, depth + 1);
  }
  const object = unwrap(collection).arguments[0];
  const written = declared(object);
  if (written?.type === "ObjectExpression") {
    const pairs: Sym[] = [];
    for (const prop of written.properties) {
      const key =
        prop.type === "Property" && !prop.computed
          ? keyName(prop.key)
          : undefined;
      if (key === undefined) return DYN;
      pairs.push({ k: "arr", e: [key, lower(prop.value, st, depth + 1)] });
    }
    return pairs.length ? { k: "arr", e: pairs } : DYN;
  }
  // An object from somewhere else: its values are known, which key each has is not
  const values: Sym = { k: "mem", o: lower(object, st, depth + 1), p: "*" };
  return { k: "arr", e: [{ k: "arr", e: [DYN, values] }] };
}

/**
 * What a name stands for when it is bound to the items of a loop: `item` is each item,
 * `{ id }` the `id` of each and `[key, value]` what each holds at that position. The item is
 * a `row`, so that everything read from it within one use belongs to the same item.
 */
function fromItems(
  loop: Node,
  collection: Sym,
  pattern: Node,
  name: string,
): Sym {
  const row: Sym = { k: "row", s: String(loop.start), c: collection };
  if (pattern.type === "Identifier") return row;
  const key = patternKey(pattern, name);
  if (key !== undefined) return { k: "mem", o: row, p: key };
  const index = patternIndex(pattern, name);
  return index === undefined ? DYN : { k: "mem", o: row, p: String(index) };
}

/**
 * The table of a parameterised test, when `fn` is its callback:
 * `it.each(table)('name', fn)`, `test.for(table)('name', fn)` or it.each`table`('name', fn).
 */
function eachTable(fn: Node): { table: Node; spread: boolean } | undefined {
  const call = fn.parent;
  if (call?.type !== "CallExpression" || !call.arguments.includes(fn)) {
    return undefined;
  }
  const outer = unwrap(call.callee);
  const tag =
    outer.type === "CallExpression"
      ? unwrap(outer.callee)
      : outer.type === "TaggedTemplateExpression"
        ? unwrap(outer.tag)
        : undefined;
  if (tag?.type !== "MemberExpression" || tag.computed) return undefined;
  const method = tag.property.name;
  if (method !== "each" && method !== "for") return undefined;
  if (outer.type === "TaggedTemplateExpression") {
    return { table: outer, spread: false };
  }
  // `each` hands a row that is an array to the callback one item per parameter
  return outer.arguments.length
    ? { table: outer.arguments[0], spread: method === "each" }
    : undefined;
}

/**
 * The rows of a table that is written out, each as far as this file shows it: a row given by
 * name is what that name was declared as, and a table spread into this one brings its rows.
 * `undefined` when a row can't be seen (a name from another file, something spread in from
 * one): it may be one value or a list of them, so which cell is which is not known.
 */
function tableRows(table: Node, depth = 0): Node[] | undefined {
  const rows: Node[] = [];
  for (const element of table.elements) {
    if (!element) continue;
    if (element.type === "SpreadElement") {
      const spread = declared(element.argument);
      const inner =
        spread?.type === "ArrayExpression" && depth < 4
          ? tableRows(spread, depth + 1)
          : undefined;
      if (!inner) return undefined;
      rows.push(...inner);
      continue;
    }
    const row = declared(element);
    if (row.type === "Identifier") return undefined;
    rows.push(row);
  }
  return rows;
}

/**
 * What the parameter at `index` of a parameterised test's callback stands for. Each row of
 * the table is one run of the test, so what is read from a row stays together.
 */
function fromTable(
  { table, spread }: { table: Node; spread: boolean },
  fn: Node,
  param: Node,
  index: number,
  name: string,
  st: LowerState,
  depth: number,
): Sym {
  if (table.type === "TaggedTemplateExpression") {
    // The first line names the columns; every `${...}` after it is one cell
    if (index !== 0) return DYN;
    const headers: string[] = (table.quasi.quasis[0]?.value.raw ?? "")
      .split("|")
      .map((header: string) => header.trim());
    const cells: Node[] = table.quasi.expressions;
    const rows: Sym[] = [];
    for (
      let at = 0;
      at + headers.length <= cells.length;
      at += headers.length
    ) {
      const columns: Record<string, Sym> = {};
      headers.forEach((header, column) => {
        columns[header] = lower(cells[at + column], st, depth + 1);
      });
      rows.push({ k: "obj", ps: columns });
    }
    return rows.length
      ? fromItems(fn, { k: "arr", e: rows }, param, name)
      : DYN;
  }

  const rows = declared(table);
  if (rows?.type !== "ArrayExpression") {
    // A table from somewhere else: its rows are only safe to read by key
    return index === 0 && param.type === "ObjectPattern"
      ? fromItems(fn, lower(table, st, depth + 1), param, name)
      : DYN;
  }
  const items = tableRows(rows);
  if (!items) return DYN;
  // `each` hands the items of a row to the callback one per parameter, and a row that is
  // not a list as the one argument
  const tuples = spread && items.some((row) => row.type === "ArrayExpression");
  const collection: Sym = {
    k: "arr",
    e: items.map((row) => {
      if (row.type !== "ArrayExpression") {
        const value = lower(row, st, depth + 1);
        if (!tuples) return value;
        return { k: "arr", e: withDefaults([value], fn, true, st, depth) };
      }
      const cells: Sym[] = [];
      let whole = true;
      for (const element of row.elements) {
        // Past something spread into a row, which cell is which is no longer known
        if (element?.type === "SpreadElement") {
          whole = false;
          break;
        }
        cells.push(element ? lower(element, st, depth + 1) : DYN);
      }
      const known = tuples ? withDefaults(cells, fn, whole, st, depth) : cells;
      return known.length ? { k: "arr", e: known } : DYN;
    }),
  };
  if (!collection.e.length) return DYN;
  if (tuples) {
    const cell: Sym = {
      k: "mem",
      o: { k: "row", s: String(fn.start), c: collection },
      p: String(index),
    };
    if (param.type === "Identifier") return cell;
    const key = patternKey(param, name);
    if (key !== undefined) return { k: "mem", o: cell, p: key };
    const at = patternIndex(param, name);
    return at === undefined ? DYN : { k: "mem", o: cell, p: String(at) };
  }
  return index === 0 ? fromItems(fn, collection, param, name) : DYN;
}

/**
 * The cells of one row as the callback receives them: a parameter the row has no cell for
 * takes its default value, when it has one.
 */
function withDefaults(
  cells: Sym[],
  fn: Node,
  whole: boolean,
  st: LowerState,
  depth: number,
): Sym[] {
  if (!whole) return cells;
  const out = [...cells];
  for (let index = cells.length; index < fn.params.length; index++) {
    const param = fn.params[index];
    out.push(
      param.type === "AssignmentPattern"
        ? lower(param.right, st, depth + 1)
        : DYN,
    );
  }
  return out;
}

/** `items.forEach((item) => ...)`: returns `items` when `fn` is that callback. */
function iteratedReceiver(fn: Node, paramIndex: number): Node | undefined {
  const call = fn.parent;
  if (
    paramIndex !== 0 ||
    call?.type !== "CallExpression" ||
    !call.arguments.includes(fn)
  ) {
    return undefined;
  }
  const callee = unwrap(call.callee);
  if (
    callee.type === "MemberExpression" &&
    !callee.computed &&
    ITERATORS.has(callee.property.name)
  ) {
    return callee.object;
  }
  return undefined;
}

function guarded(node: Node, st: LowerState, depth: number): Sym {
  if (st.active.has(node)) return DYN;
  st.active.add(node);
  const result = lower(node, st, depth + 1);
  st.active.delete(node);
  return result;
}

function fromLocals(
  statements: Node[],
  name: string,
  st: LowerState,
  depth: number,
): Sym | undefined {
  for (const raw of statements) {
    const statement =
      raw.type === "ExportNamedDeclaration" && raw.declaration
        ? raw.declaration
        : raw;
    if (statement.type === "VariableDeclaration") {
      for (const decl of statement.declarations) {
        if (!bindsName(decl.id, name)) continue;
        if (!decl.init) return DYN;
        if (decl.id.type === "Identifier") return guarded(decl.init, st, depth);
        const key = patternKey(decl.id, name);
        return key === undefined
          ? DYN
          : { k: "mem", o: guarded(decl.init, st, depth), p: key };
      }
    } else if (
      statement.type === "FunctionDeclaration" &&
      statement.id?.name === name
    ) {
      return lowerFunction(statement, st, depth + 1);
    } else if (
      statement.type === "ClassDeclaration" &&
      statement.id?.name === name
    ) {
      return DYN;
    }
  }
  return undefined;
}

function fromParams(
  fn: Node,
  name: string,
  st: LowerState,
  depth: number,
): Sym | undefined {
  for (let index = 0; index < fn.params.length; index++) {
    let param = fn.params[index];
    if (!bindsName(param, name)) continue;
    if (param.type === "TSParameterProperty") param = param.parameter;
    let def: Node | undefined;
    if (param.type === "AssignmentPattern") {
      def = param.right;
      param = param.left;
    }
    const table = eachTable(fn);
    if (table) return fromTable(table, fn, param, index, name, st, depth);
    const receiver = iteratedReceiver(fn, index);
    if (receiver) {
      return fromItems(fn, collectionOf(receiver, st, depth), param, name);
    }
    if (param.type === "Identifier") {
      st.fns.add(fn);
      return def
        ? { k: "par", n: name, d: lower(def, st, depth + 1) }
        : { k: "par", n: name };
    }
    const key = patternKey(param, name);
    if (key === undefined) return DYN;
    st.fns.add(fn);
    const prop = param.properties.find(
      (candidate: Node) =>
        candidate.type === "Property" && keyName(candidate.key) === key,
    );
    const propDef =
      prop?.value.type === "AssignmentPattern" ? prop.value.right : undefined;
    return propDef
      ? { k: "par", n: name, d: lower(propDef, st, depth + 1) }
      : { k: "par", n: name };
  }
  return undefined;
}

/** Resolves an identifier lexically; whatever reaches module scope becomes a `ref`. */
function lowerIdentifier(id: Node, st: LowerState, depth: number): Sym {
  const name: string = id.name;
  for (let scope = id.parent; scope; scope = scope.parent) {
    if (scope.type === "Program") break;
    const statements =
      scope.type === "BlockStatement" ||
      scope.type === "StaticBlock" ||
      scope.type === "TSModuleBlock"
        ? scope.body
        : scope.type === "SwitchCase"
          ? scope.consequent
          : undefined;
    if (statements) {
      const local = fromLocals(statements, name, st, depth);
      if (local !== undefined) return local;
    } else if (
      (scope.type === "ForOfStatement" || scope.type === "ForInStatement") &&
      scope.left.type === "VariableDeclaration" &&
      bindsName(scope.left.declarations[0]?.id, name)
    ) {
      if (scope.type === "ForInStatement") return DYN;
      return fromItems(
        scope,
        collectionOf(scope.right, st, depth),
        scope.left.declarations[0].id,
        name,
      );
    } else if (isFunction(scope)) {
      const param = fromParams(scope, name, st, depth);
      if (param !== undefined) return param;
    } else if (scope.type === "CatchClause" && bindsName(scope.param, name)) {
      return DYN;
    }
  }
  return { k: "ref", n: name };
}

// ---------------------------------------------------------------------------
// Helper detection
// ---------------------------------------------------------------------------

function isAncestor(ancestor: Node, node: Node): boolean {
  for (let current = node.parent; current; current = current.parent) {
    if (current === ancestor) return true;
  }
  return false;
}

function isTopLevel(node: Node): boolean {
  let parent = node.parent;
  if (parent?.type === "VariableDeclarator") parent = parent.parent?.parent;
  if (
    parent?.type === "ExportNamedDeclaration" ||
    parent?.type === "ExportDefaultDeclaration"
  ) {
    parent = parent.parent;
  }
  return parent?.type === "Program";
}

/** `Cypress.Commands.<method>(...)` */
function isCommandsCall(call: Node, method: string): boolean {
  const callee = unwrap(call.callee);
  return (
    callee.type === "MemberExpression" &&
    callee.property?.name === method &&
    callee.object.type === "MemberExpression" &&
    callee.object.property?.name === "Commands"
  );
}

/** Does the command receive the subject of the chain before its own arguments? */
const takesSubject = (call: Node) =>
  call.arguments.some(
    (arg: Node) =>
      arg.type === "ObjectExpression" &&
      arg.properties.some(
        (prop: Node) =>
          prop.type === "Property" &&
          keyName(prop.key) === "prevSubject" &&
          !(prop.value.type === "Literal" && prop.value.value === false),
      ),
  );

const WRAPPERS = new Set([
  "ParenthesizedExpression",
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "TSTypeAssertion",
]);

/** The name a class or an object literal is declared under at module scope. */
function declaredName(node: Node): string | undefined {
  if (node.type === "ClassDeclaration") {
    if (!isTopLevel(node)) return undefined;
    return (
      node.id?.name ??
      (node.parent?.type === "ExportDefaultDeclaration" ? "default" : undefined)
    );
  }
  // const pages = { ... }, const Page = class { ... }, export default Object.freeze({ ... })
  let value = node;
  let parent = node.parent;
  while (
    parent &&
    (WRAPPERS.has(parent.type) ||
      (parent.type === "CallExpression" &&
        parent.arguments[0] === value &&
        /^(?:freeze|seal)$/.test(objectMembers(parent) ?? "")))
  ) {
    value = parent;
    parent = parent.parent;
  }
  if (parent?.type === "ExportDefaultDeclaration") return "default";
  return parent?.type === "VariableDeclarator" &&
    parent.init === value &&
    parent.id.type === "Identifier" &&
    isTopLevel(value)
    ? parent.id.name
    : undefined;
}

/** The class or object a method or a function-valued property belongs to. */
function ownerOf(member: Node): string | undefined {
  const holder = member.parent;
  if (holder?.type === "ClassBody") return declaredName(holder.parent);
  return holder?.type === "ObjectExpression" ? declaredName(holder) : undefined;
}

/** The name call sites use for this function, if it has one we can match on. */
function helperIdentity(fn: Node):
  | {
      n: string;
      st: HelperDef["st"];
      off: number;
      top: boolean;
      own?: string;
    }
  | undefined {
  const parent = fn.parent;
  if (fn.type === "FunctionDeclaration" && fn.id) {
    return { n: fn.id.name, st: "bare", off: 0, top: isTopLevel(fn) };
  }
  if (!parent) return undefined;
  // export default (name) => ..., which each importer calls by a name of its own
  if (parent.type === "ExportDefaultDeclaration") {
    return { n: "default", st: "bare", off: 0, top: true };
  }
  if (
    parent.type === "VariableDeclarator" &&
    parent.init === fn &&
    parent.id.type === "Identifier"
  ) {
    return { n: parent.id.name, st: "bare", off: 0, top: isTopLevel(fn) };
  }
  if (
    (parent.type === "Property" || parent.type === "PropertyDefinition") &&
    parent.value === fn &&
    !parent.computed
  ) {
    const name = keyName(parent.key);
    if (name === undefined) return undefined;
    // Cypress.Commands.addAll([options], { name(args) { ... } })
    const call = parent.parent?.parent;
    if (
      call?.type === "CallExpression" &&
      call.arguments.includes(parent.parent) &&
      isCommandsCall(call, "addAll")
    ) {
      return {
        n: name,
        st: "command",
        off: takesSubject(call) ? 1 : 0,
        top: false,
      };
    }
    const own = ownerOf(parent);
    return { n: name, st: "member", off: 0, top: false, ...(own && { own }) };
  }
  if (
    parent.type === "MethodDefinition" &&
    parent.kind === "method" &&
    !parent.computed
  ) {
    const name = keyName(parent.key);
    if (name === undefined) return undefined;
    const own = ownerOf(parent);
    return { n: name, st: "member", off: 0, top: false, ...(own && { own }) };
  }
  // Cypress.Commands.add('name', [options], fn), and addQuery('name', fn)
  if (parent.type === "CallExpression" && parent.arguments.includes(fn)) {
    const callee = unwrap(parent.callee);
    const first = parent.arguments[0];
    const named = first?.type === "Literal" && typeof first.value === "string";
    if (named && isCommandsCall(parent, "add")) {
      return {
        n: first.value,
        st: "command",
        off: takesSubject(parent) ? 1 : 0,
        top: false,
      };
    }
    // The outer function of a query takes the arguments; the one it returns, the subject
    if (named && isCommandsCall(parent, "addQuery")) {
      return { n: first.value, st: "command", off: 0, top: false };
    }
    // WebdriverIO: browser.addCommand('name', fn)
    if (
      callee.type === "MemberExpression" &&
      callee.property?.name === "addCommand" &&
      first?.type === "Literal" &&
      typeof first.value === "string"
    ) {
      return { n: first.value, st: "member", off: 0, top: false };
    }
  }
  return undefined;
}

interface Sink {
  uses: Use[];
  defs: HelperDef[];
}

/** Calls that hand back another document: a frame inside the page. */
const FRAME_CALLS = new Set(["frameLocator", "contentFrame", "iframe"]);

/** Is this what a call is made on, somewhere down the chain, a frame? */
function entersFrame(node: Node, depth = 0): boolean {
  let current = unwrap(node);
  for (let hops = 0; current && hops < 40; hops++) {
    if (current.type === "AwaitExpression") {
      current = unwrap(current.argument);
    } else if (current.type === "MemberExpression") {
      if (current.object.type === "ThisExpression") {
        // this.frame, set from page.frameLocator(...) in a field or the constructor
        const found =
          current.computed || depth >= 4 ? undefined : thisValue(current);
        return !!found && !found.method && entersFrame(found.value, depth + 1);
      }
      current = unwrap(current.object);
    } else if (current.type === "CallExpression") {
      const callee = unwrap(current.callee);
      if (callee.type === "MemberExpression" && !callee.computed) {
        const name: string = callee.property.name;
        const first = current.arguments[0];
        if (
          FRAME_CALLS.has(name) ||
          (name === "frame" && first) ||
          // Cypress: cy.get('iframe').its('0.contentDocument.body')
          (name === "its" &&
            first?.type === "Literal" &&
            typeof first.value === "string" &&
            /content(?:Document|Window)/.test(first.value))
        ) {
          return true;
        }
      }
      current = callee;
    } else if (current.type === "Identifier") {
      if (depth >= 4) return false;
      const init = declared(current);
      return !!init && init !== current && entersFrame(init, depth + 1);
    } else {
      return false;
    }
  }
  return false;
}

/**
 * Is the selector at `node` one for a document that isn't the app's page: what sits inside a
 * frame (`page.frameLocator('#pay').locator('#card')`), or the page of another site
 * (`cy.origin('https://login.example.com', () => { ... })`)? The app's source says nothing
 * about either, so there is nothing to check them against.
 */
function isForeign(node: Node): boolean {
  // The call the selector is handed to: for a string, the nearest one it is an argument of
  let call: Node | undefined =
    node.type === "CallExpression" ? node : undefined;
  for (let current = node; !call && current.parent; current = current.parent) {
    const parent = current.parent;
    if (
      parent.type === "CallExpression" &&
      parent.arguments.includes(current)
    ) {
      call = parent;
    } else if (isFunction(parent) || isStatement(parent)) {
      break;
    }
  }
  if (call) {
    const callee = unwrap(call.callee);
    if (callee.type === "MemberExpression" && entersFrame(callee.object)) {
      return true;
    }
  }
  for (let current = node.parent; current; current = current.parent) {
    if (!isFunction(current)) continue;
    const parent = current.parent;
    if (
      parent?.type !== "CallExpression" ||
      !parent.arguments.includes(current)
    ) {
      continue;
    }
    const callee = unwrap(parent.callee);
    if (
      callee.type === "MemberExpression" &&
      !callee.computed &&
      callee.property.name === "origin" &&
      isCypressChain(callee.object)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Records a use site. If the selector depends on a parameter of an enclosing named function,
 * that function is a helper: its call sites are checked instead of this (dynamic) use.
 */
function register(
  parsed: Parsed,
  node: Node,
  start: number,
  body: Body,
  st: LowerState,
  sink: Sink,
) {
  if (isIgnored(parsed, node, start) || isForeign(node)) return;
  for (const fn of st.fns) {
    if (!isAncestor(fn, node)) continue;
    const identity = helperIdentity(fn);
    // Bare calls are matched to their declaration, so only method names need the guard
    if (!identity || (identity.st === "member" && RESERVED.has(identity.n)))
      continue;
    sink.defs.push({
      ...identity,
      ps: fn.params.map((param: Node) => lowerParam(param, newState(), 0)),
      id: fn.start,
      b: body,
    });
    return;
  }
  sink.uses.push({
    ...position(parsed, start),
    t: snippet(parsed, start, node.end),
    b: body,
  });
}

// ---------------------------------------------------------------------------
// Phase A
// ---------------------------------------------------------------------------

function staticText(node: Node): string | undefined {
  if (node.type === "Literal")
    return typeof node.value === "string" ? node.value : undefined;
  if (node.type === "TemplateLiteral") {
    return node.quasis
      .map((quasi: Node) => quasi.value.cooked ?? "")
      .join("\0");
  }
  if (node.type === "BinaryExpression" && node.operator === "+") {
    return `${staticText(unwrap(node.left)) ?? ""}\0${staticText(unwrap(node.right)) ?? ""}`;
  }
  return undefined;
}

/** The module a `require('./x')` names. */
function requiredModule(node: Node): string | undefined {
  if (
    node?.type !== "CallExpression" ||
    node.callee.type !== "Identifier" ||
    node.callee.name !== "require" ||
    node.arguments.length !== 1
  ) {
    return undefined;
  }
  const argument = node.arguments[0];
  return argument.type === "Literal" && typeof argument.value === "string"
    ? argument.value
    : undefined;
}

function collectDeclarations(program: Node, facts: ModuleFacts) {
  const specifierName = (node: Node): string => node.name ?? String(node.value);

  /** const { save, cancel } = IDS and const [first] = IDS, at module scope */
  const destructure = (pattern: Node, value: Sym) => {
    const bind = (target: Node, from: Sym) => {
      const inner = target?.type === "AssignmentPattern" ? target.left : target;
      if (inner?.type === "Identifier") facts.decls[inner.name] = from;
      else if (inner) destructure(inner, from);
    };
    if (pattern.type === "ObjectPattern") {
      for (const prop of pattern.properties) {
        if (prop.type !== "Property" || prop.computed) continue;
        const key = keyName(prop.key);
        if (key !== undefined) bind(prop.value, { k: "mem", o: value, p: key });
      }
    } else if (pattern.type === "ArrayPattern") {
      pattern.elements.forEach((element: Node, index: number) => {
        if (element && element.type !== "RestElement") {
          bind(element, { k: "mem", o: value, p: String(index) });
        }
      });
    }
  };

  /** A class as the object of its static members, and what it extends. */
  const declareClass = (name: string, node: Node) => {
    const props: Record<string, Sym> = {};
    for (const member of node.body.body) {
      if (!member.static || member.computed) continue;
      const key = keyName(member.key);
      if (key === undefined || !member.value) continue;
      if (
        member.type === "PropertyDefinition" ||
        member.type === "MethodDefinition"
      ) {
        props[key] = lower(member.value, newState(), 0);
      }
    }
    facts.decls[name] = { k: "obj", ps: props };
    if (node.superClass) {
      (facts.supers ??= {})[name] = lower(node.superClass, newState(), 0);
    }
  };

  /** const el = require('./el'), const { el } = require('./el'), require('./el').el */
  const importRequired = (id: Node, init: Node): boolean => {
    const value = unwrap(init);
    const specifier = requiredModule(value);
    if (specifier !== undefined) {
      if (id.type === "Identifier") {
        facts.imports[id.name] = [specifier, COMMONJS];
        return true;
      }
      if (id.type !== "ObjectPattern") return false;
      for (const prop of id.properties) {
        if (prop.type !== "Property" || prop.computed) continue;
        const key = keyName(prop.key);
        const local =
          prop.value?.type === "AssignmentPattern"
            ? prop.value.left
            : prop.value;
        if (key !== undefined && local?.type === "Identifier") {
          facts.imports[local.name] = [specifier, key];
        }
      }
      return true;
    }
    const from =
      value?.type === "MemberExpression" && !value.computed
        ? requiredModule(unwrap(value.object))
        : undefined;
    if (from === undefined || id.type !== "Identifier") return false;
    facts.imports[id.name] = [from, value.property.name];
    return true;
  };

  /** module.exports = el, module.exports = { el }, exports.el = ... */
  const exportAssigned = (left: Node, right: Node) => {
    const isExports = (node: Node) =>
      (node?.type === "Identifier" && node.name === "exports") ||
      (node?.type === "MemberExpression" &&
        !node.computed &&
        node.object.type === "Identifier" &&
        node.object.name === "module" &&
        node.property.name === "exports");
    const named = (name: string, value: Node) => {
      if (Object.hasOwn(facts.decls, name)) return;
      if (value.type !== "Identifier") {
        facts.decls[name] = lower(value, newState(), 0);
      } else if (value.name !== name) {
        facts.decls[name] = { k: "ref", n: value.name };
      }
    };
    if (isExports(left)) {
      const value = unwrap(right);
      facts.decls.default =
        value.type === "Identifier"
          ? { k: "ref", n: value.name }
          : lower(value, newState(), 0);
      if (value.type !== "ObjectExpression") return;
      for (const prop of value.properties) {
        if (prop.type !== "Property" || prop.computed) continue;
        const key = keyName(prop.key);
        if (key !== undefined) named(key, unwrap(prop.value));
      }
    } else if (
      left.type === "MemberExpression" &&
      !left.computed &&
      isExports(left.object)
    ) {
      const name: string = left.property.name;
      const value = unwrap(right);
      named(name, value);
      // module.exports = { ... } first, then module.exports.more = ...
      const whole = facts.decls.default;
      if (typeof whole === "object" && whole.k === "obj") {
        whole.ps[name] = lower(value, newState(), 0);
      }
    }
  };

  const declare = (statement: Node) => {
    if (statement.type === "ExpressionStatement") {
      const expression = unwrap(statement.expression);
      const specifier = requiredModule(expression);
      if (specifier !== undefined) (facts.bare ??= []).push(specifier);
      else if (
        expression?.type === "AssignmentExpression" &&
        expression.operator === "="
      ) {
        exportAssigned(expression.left, expression.right);
      }
    } else if (statement.type === "VariableDeclaration") {
      for (const decl of statement.declarations) {
        if (!decl.init) continue;
        if (importRequired(decl.id, decl.init)) continue;
        if (decl.id.type !== "Identifier") {
          destructure(decl.id, lower(decl.init, newState(), 0));
        } else if (unwrap(decl.init)?.type === "ClassExpression") {
          declareClass(decl.id.name, unwrap(decl.init));
        } else {
          facts.decls[decl.id.name] = lower(decl.init, newState(), 0);
        }
      }
    } else if (
      statement.type === "FunctionDeclaration" &&
      statement.id &&
      statement.body
    ) {
      facts.decls[statement.id.name] = lowerFunction(statement, newState(), 0);
    } else if (statement.type === "TSEnumDeclaration") {
      const props: Record<string, Sym> = {};
      for (const member of statement.body?.members ?? statement.members ?? []) {
        const name = keyName(member.id);
        const value = member.initializer
          ? lower(member.initializer, newState(), 0)
          : undefined;
        if (name !== undefined && typeof value === "string")
          props[name] = value;
      }
      facts.decls[statement.id.name] = { k: "obj", ps: props };
    } else if (statement.type === "ClassDeclaration" && statement.id) {
      declareClass(statement.id.name, statement);
    }
  };

  for (const statement of program.body) {
    switch (statement.type) {
      case "ImportDeclaration":
        if (statement.importKind === "type") break;
        if (!statement.specifiers.length) {
          (facts.bare ??= []).push(statement.source.value);
        }
        for (const specifier of statement.specifiers) {
          const imported =
            specifier.type === "ImportDefaultSpecifier"
              ? "default"
              : specifier.type === "ImportNamespaceSpecifier"
                ? "*"
                : specifierName(specifier.imported);
          facts.imports[specifier.local.name] = [
            statement.source.value,
            imported,
          ];
        }
        break;
      case "ExportNamedDeclaration":
        if (statement.declaration) {
          declare(statement.declaration);
        } else {
          for (const specifier of statement.specifiers) {
            const local = specifierName(specifier.local);
            const exported = specifierName(specifier.exported);
            if (statement.source)
              facts.imports[exported] = [statement.source.value, local];
            else if (local !== exported)
              facts.decls[exported] = { k: "ref", n: local };
          }
        }
        break;
      case "ExportAllDeclaration":
        if (statement.exported) {
          facts.imports[specifierName(statement.exported)] = [
            statement.source.value,
            "*",
          ];
        } else {
          facts.stars.push(statement.source.value);
        }
        break;
      case "ExportDefaultDeclaration": {
        const declaration = statement.declaration;
        if (
          declaration.type === "FunctionDeclaration" ||
          declaration.type === "ClassDeclaration"
        ) {
          declare(declaration);
          if (declaration.id)
            facts.decls.default = { k: "ref", n: declaration.id.name };
          else if (declaration.type === "FunctionDeclaration") {
            facts.decls.default = lowerFunction(declaration, newState(), 0);
          } else {
            declareClass("default", declaration);
          }
        } else {
          facts.decls.default = lower(declaration, newState(), 0);
        }
        break;
      }
      default:
        declare(statement);
    }
  }
}

const normalizeText = (text: string) => text.replace(/\s+/g, " ").trim();

/**
 * How often `needle` stands on its own in the file: as a whole string, or as the text of an
 * element. The name of a test is not text the test supplies, so `titles` are left out.
 */
function standalone(
  text: string,
  needle: string,
  titles: [number, number][],
): number {
  let count = 0;
  for (
    let at = text.indexOf(needle);
    at !== -1;
    at = text.indexOf(needle, at + needle.length)
  ) {
    const before = text[at - 1] ?? "";
    const after = text[at + needle.length] ?? "";
    if (
      "'\"`>".includes(before) &&
      "'\"`<".includes(after) &&
      !titles.some(([from, to]) => at >= from && at < to)
    ) {
      count++;
    }
  }
  return count;
}

const TITLED =
  /^(?:it|test|describe|context|specify|suite|scenario|feature|step|fit|xit|fdescribe|xdescribe|xtest)$/;

/** Where the names of tests and suites are written: `it('saves the form', ...)`. */
function titleRanges(parsed: Parsed): [number, number][] {
  const ranges: [number, number][] = [];
  for (const call of parsed.calls) {
    const title = call.arguments[0];
    if (title?.type !== "Literal" && title?.type !== "TemplateLiteral")
      continue;
    // it(...), it.only(...), test.describe(...), it.each(table)(...)
    let root = unwrap(call.callee);
    while (root) {
      if (root.type === "MemberExpression") root = unwrap(root.object);
      else if (root.type === "CallExpression") root = unwrap(root.callee);
      else if (root.type === "TaggedTemplateExpression")
        root = unwrap(root.tag);
      else break;
    }
    if (root?.type === "Identifier" && TITLED.test(root.name)) {
      ranges.push([title.start, title.end]);
    }
  }
  return ranges;
}

/**
 * The arguments of calls that take a selector, an id, a class name or text (see sinks.ts).
 * Test attributes are found wherever they are written; everything else is only read here.
 */
function collectQueries(parsed: Parsed, facts: TestFacts, sink: Sink) {
  const typed = new Set<string>();
  const lookups = new Map<string, number>();
  const queries: { node: Node; start: number; query: Query }[] = [];
  const flags = {
    ember: parsed.text.includes("@ember/test-helpers"),
    vue: parsed.text.includes("@vue/test-utils"),
    dom: TOUCHES_A_PAGE.test(parsed.text),
  };
  for (const call of parsed.calls) {
    if (!call.arguments.length) continue;
    const start = startOf(call);
    for (const query of queriesOf(call, flags))
      queries.push({ node: call, start, query });
  }
  for (const { node, query } of parsed.held) {
    queries.push({ node, start: node.value.start, query });
  }
  {
    for (const { node, start, query } of queries) {
      const st = newState();
      const argument = unwrap(query.arg);
      const sym =
        query.as === "ti"
          ? regexToPattern(argument.regex.pattern, argument.regex.flags)
          : lower(argument, st, 0);
      if (query.as === "d") {
        if (typeof sym !== "string") continue;
        for (const part of sym.split(WILD)) {
          const text = normalizeText(part).toLowerCase();
          if (text.length > 1) typed.add(text);
        }
        continue;
      }
      const selector = query.as === "s" || query.as === "x";
      const regex = typeof sym === "object" && sym.k === "re";
      // .should('match', /\.html$/) tests text against an expression: no selector there
      if (regex && selector) continue;
      const known = typeof sym === "string" ? sym : regex ? sym.p : undefined;
      if (known !== undefined) {
        if (!known || isPureWildcard(known)) continue;
        if (selector && !worthKeeping(known)) continue;
        if (query.as === "t" && !known.includes(WILD)) {
          lookups.set(known, (lookups.get(known) ?? 0) + 1);
        }
      } else if (typeof sym === "object" && sym.k === "dyn") {
        continue;
      }
      const body: Body =
        query.on === undefined
          ? { q: sym, as: query.as }
          : { q: sym, as: query.as, on: lower(unwrap(query.on), st, 0) };
      register(parsed, node, start, body, st, sink);
    }
  }
  // Text the file also holds somewhere else is text it supplies: a mocked response, the
  // markup of a component test. It can't go missing from the app's source.
  const titles = lookups.size ? titleRanges(parsed) : [];
  for (const [text, count] of lookups) {
    if (standalone(parsed.text, text, titles) > count) {
      typed.add(normalizeText(text).toLowerCase());
    }
  }
  if (typed.size) facts.typed = [...typed];
}

export function analyze(parsed: Parsed, css: CssMatchers): TestFacts {
  const facts: TestFacts = {
    imports: {},
    stars: [],
    decls: Object.create(null),
    uses: [],
    defs: [],
    callees: [],
    methods: [],
    scanned: [],
    calls: [],
    wdefs: [],
  };
  if (parsed.broken) facts.broken = parsed.broken;
  collectDeclarations(parsed.program, facts);
  // Plain object again so it serialises and compares like any other record
  facts.decls = { ...facts.decls };

  const callees = new Set<string>();
  const aliases: HelperAlias[] = [];
  for (const call of parsed.calls) {
    const callee = unwrap(call.callee);
    if (callee.type === "Identifier") callees.add(callee.name);
    else if (callee.type === "MemberExpression" && !callee.computed) {
      callees.add(callee.property.name);
      aliases.push(...aliasesOf(call, callee));
    }
  }
  facts.callees = [...callees];
  if (aliases.length) facts.aliases = aliases;

  // `[${ATTR}="save"]` and '[' + ATTR + '="save"]' name the attribute somewhere else
  const hasCss =
    css.marker.test(parsed.text) || /\[\$\{|\[["'`]\s*\+/.test(parsed.text);
  const owned: Record<string, string[]> = Object.create(null);
  const sink: Sink = { uses: facts.uses, defs: facts.defs };
  collectQueries(parsed, facts, sink);
  const visit = (node: Node) => {
    if (
      (node.type === "MethodDefinition" ||
        ((node.type === "Property" || node.type === "PropertyDefinition") &&
          node.value &&
          isFunction(node.value))) &&
      !node.computed
    ) {
      const name = keyName(node.key);
      // An overload or an abstract method has no body: it is not another method
      const written = node.type !== "MethodDefinition" || node.value?.body;
      if (name !== undefined && written) {
        facts.methods.push(name);
        const owner = ownerOf(node);
        if (owner !== undefined) (owned[owner] ??= []).push(name);
      }
    }
    if (hasCss) {
      const text = staticText(node);
      if (text !== undefined) {
        if (css.marker.test(text)) {
          const st = newState();
          register(
            parsed,
            node,
            node.start,
            { css: lower(node, st, 0) },
            st,
            sink,
          );
          return;
        }
        if (node.type === "Literal") return;
      }
    }
    for (const key in node) {
      if (SKIP_KEYS.has(key)) continue;
      const value = node[key];
      if (!value || typeof value !== "object") continue;
      if (Array.isArray(value)) {
        for (const child of value)
          if (child && typeof child.type === "string") visit(child);
      } else if (typeof value.type === "string") {
        visit(value);
      }
    }
  };
  visit(parsed.program);
  if (Object.keys(owned).length) facts.owned = { ...owned };
  return facts;
}

/**
 * Helpers registered by handing over a function that is declared somewhere else:
 * Cypress.Commands.add('getByTest', getByTest), browser.addCommand('byTest', byTest).
 */
function aliasesOf(call: Node, callee: Node): HelperAlias[] {
  const args: Node[] = call.arguments;
  const first = args[0];
  const named = first?.type === "Literal" && typeof first.value === "string";
  if (
    named &&
    (isCommandsCall(call, "add") || isCommandsCall(call, "addQuery"))
  ) {
    const fn = args.slice(1).find((arg) => arg.type === "Identifier");
    return fn
      ? [
          {
            n: first.value,
            f: fn.name,
            off: takesSubject(call) ? 1 : 0,
            st: "command",
          },
        ]
      : [];
  }
  if (isCommandsCall(call, "addAll")) {
    const out: HelperAlias[] = [];
    for (const arg of args) {
      if (arg.type !== "ObjectExpression") continue;
      for (const prop of arg.properties) {
        if (prop.type !== "Property" || prop.computed) continue;
        const name = keyName(prop.key);
        if (name !== undefined && prop.value.type === "Identifier") {
          out.push({
            n: name,
            f: prop.value.name,
            off: takesSubject(call) ? 1 : 0,
            st: "command",
          });
        }
      }
    }
    return out;
  }
  return named &&
    callee.property.name === "addCommand" &&
    args[1]?.type === "Identifier"
    ? [{ n: first.value, f: args[1].name, off: 0, st: "member" }]
    : [];
}

// ---------------------------------------------------------------------------
// Phase B
// ---------------------------------------------------------------------------

/** Is this call chained off `cy` (or `Cypress`)? */
function isCypressChain(node: Node): boolean {
  let current = unwrap(node);
  while (current) {
    if (current.type === "MemberExpression") current = unwrap(current.object);
    else if (current.type === "CallExpression")
      current = unwrap(current.callee);
    else break;
  }
  return (
    current?.type === "Identifier" &&
    (current.name === "cy" || current.name === "Cypress")
  );
}

/** Collects calls to the named helpers. New helper definitions (wrappers) land in `wdefs`. */
export function extractCalls(
  parsed: Parsed,
  names: Set<string>,
): { calls: Use[]; wdefs: HelperDef[] } {
  const sink: Sink = { uses: [], defs: [] };
  for (const call of parsed.calls) {
    const callee = unwrap(call.callee);
    let name: string;
    let mode: 0 | 1 | 2;
    let start: number;
    if (callee.type === "Identifier") {
      name = callee.name;
      mode = 0;
      start = callee.start;
    } else if (callee.type === "MemberExpression" && !callee.computed) {
      name = callee.property.name;
      mode = isCypressChain(callee.object) ? 2 : 1;
      start = callee.property.start;
    } else {
      continue;
    }
    if (!names.has(name)) continue;
    const st = newState();
    const args = call.arguments.map((arg: Node) =>
      arg.type === "SpreadElement" ? DYN : lower(arg, st, 0),
    );
    const body: Body = { h: name, a: args, m: mode };
    if (mode === 1) Object.assign(body, receiverOf(callee.object));
    register(parsed, call, start, body, st, sink);
  }
  return { calls: sink.uses, wdefs: sink.defs };
}

/**
 * What a method is called on, when it is short enough to follow: `billing`, `this.billing`,
 * `pages.billing`, `new BillingPage()`. Lowered on its own, so that a receiver which is a
 * parameter doesn't turn the function around the call into a helper.
 */
function receiverOf(node: Node): { o?: Sym; r?: string } {
  const object = unwrap(node);
  if (object.type === "ThisExpression") {
    // A method of the same class or object
    const holder = thisHolder(object);
    const owner =
      holder &&
      declaredName(holder.type === "ClassBody" ? holder.parent : holder);
    return owner ? { o: { k: "ref", n: owner } } : {};
  }
  let root = object;
  for (let hops = 0; hops < 3; hops++) {
    if (root.type !== "MemberExpression" || root.computed) break;
    root = unwrap(root.object);
  }
  const out: { o?: Sym; r?: string } = {};
  if (object.type === "Identifier") out.r = object.name;
  else if (object.type === "MemberExpression" && !object.computed) {
    out.r = object.property.name;
  } else if (object.type === "NewExpression") {
    const made = unwrap(object.callee);
    if (made.type === "Identifier") out.r = made.name;
  }
  if (
    root.type === "Identifier" ||
    root.type === "ThisExpression" ||
    object.type === "NewExpression"
  ) {
    out.o = lower(object, newState(), 0);
  }
  return out;
}

/** A module's declarations and imports, for a file that is only read to follow a name into. */
export function moduleFacts(parsed: Parsed): ModuleFacts {
  const facts: ModuleFacts = {
    imports: {},
    stars: [],
    decls: Object.create(null),
  };
  collectDeclarations(parsed.program, facts);
  facts.decls = { ...facts.decls };
  return facts;
}

/** Lowers a standalone expression (used for bound attributes in frontend templates). */
export function lowerExpression(program: Node): Sym {
  prepare(program, "");
  const statement = program.body[0];
  return statement?.type === "ExpressionStatement"
    ? lower(statement.expression, newState(), 0)
    : DYN;
}
