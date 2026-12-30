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
  worthKeeping,
  type Query,
} from "./sinks.js";
import {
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
  /** m: 0 = bare call `el()`, 1 = method call `page.el()`, 2 = Cypress chain `cy.el()` */
  | { h: string; a: Sym[]; m: 0 | 1 | 2 };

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
  b: Body;
}

export interface TestFacts extends ModuleFacts {
  uses: Use[];
  defs: HelperDef[];
  /** Names this file calls with arguments; a cheap filter for phase B. */
  callees: string[];
  /** Names of methods and function-valued properties declared here. */
  methods: string[];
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
  hasIgnores: boolean;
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

/** Links every node to its parent and collects call expressions in one pass. */
export function prepare(program: Node, text: string): Parsed {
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
    hasIgnores: text.includes(IGNORE_MARKER),
  };
}

function position(parsed: Parsed, offset: number): { l: number; c: number } {
  const starts = parsed.lineStarts;
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (starts[mid]! <= offset) low = mid;
    else high = mid - 1;
  }
  return { l: low + 1, c: offset - starts[low]! + 1 };
}

/** True when the line at `offset`, or the line above it, carries a `selector-drift-ignore` comment. */
function isIgnored(parsed: Parsed, offset: number): boolean {
  if (!parsed.hasIgnores) return false;
  const line = position(parsed, offset).l;
  const from = parsed.lineStarts[Math.max(0, line - 2)]!;
  const to = parsed.lineStarts[line] ?? parsed.text.length;
  return parsed.text.slice(from, to).includes(IGNORE_MARKER);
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
export function regexToPattern(source: string): string {
  let out = "";
  const anchoredStart = source.startsWith("^");
  const anchoredEnd = source.endsWith("$") && !source.endsWith("\\$");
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
        return regexToPattern(node.regex.pattern);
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
    case "BinaryExpression":
      if (node.operator !== "+") return DYN;
      return cat([
        lower(node.left, st, depth + 1),
        lower(node.right, st, depth + 1),
      ]);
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
    case "ArrayExpression":
      return alt(
        node.elements
          .filter(Boolean)
          .map((element: Node) =>
            lower(
              element.type === "SpreadElement" ? element.argument : element,
              st,
              depth + 1,
            ),
          ),
      );
    case "ObjectExpression": {
      const props: Record<string, Sym> = {};
      for (const prop of node.properties) {
        if (prop.type !== "Property" || prop.computed) continue;
        const name = keyName(prop.key);
        if (name !== undefined) props[name] = lower(prop.value, st, depth + 1);
      }
      return { k: "obj", ps: props };
    }
    case "ArrowFunctionExpression":
    case "FunctionExpression":
      return lowerFunction(node, st, depth + 1);
    case "Identifier":
      return lowerIdentifier(node, st, depth + 1);
    case "MemberExpression": {
      if (node.object.type === "ThisExpression") return DYN;
      const object = lower(node.object, st, depth + 1);
      if (!node.computed) return { k: "mem", o: object, p: node.property.name };
      const key = unwrap(node.property);
      return {
        k: "mem",
        o: object,
        p:
          key.type === "Literal" && typeof key.value === "string"
            ? key.value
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

/** `Object.keys(x)`, `Object.values(x)` or `Object.entries(x)`: which of the three. */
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
    /^(?:keys|values|entries)$/.test(callee.property.name)
    ? callee.property.name
    : undefined;
}

/** The expression a name was declared with, when that is in this file: `const x = [...]`. */
function declared(node: Node): Node {
  const id = unwrap(node);
  if (id?.type !== "Identifier") return id;
  for (let scope = id.parent; scope; scope = scope.parent) {
    const statements =
      scope.type === "Program" || scope.type === "BlockStatement"
        ? scope.body
        : undefined;
    for (const raw of statements ?? []) {
      const statement =
        raw.type === "ExportNamedDeclaration" && raw.declaration
          ? raw.declaration
          : raw;
      if (statement.type !== "VariableDeclaration") continue;
      for (const decl of statement.declarations) {
        if (decl.id.type === "Identifier" && decl.id.name === id.name) {
          return decl.init && statement.kind === "const"
            ? unwrap(decl.init)
            : id;
        }
      }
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
  return alt(keys);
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
 * What a destructured name stands for when it is taken from the items of `collection`:
 * `{ id }` is the `id` of each, and `[key, value]` of `Object.entries(x)` its keys and values.
 */
function fromItems(
  collection: Node,
  pattern: Node,
  name: string,
  st: LowerState,
  depth: number,
): Sym {
  const key = patternKey(pattern, name);
  if (key !== undefined) {
    return { k: "mem", o: lower(collection, st, depth + 1), p: key };
  }
  const index = patternIndex(pattern, name);
  if (index === undefined || objectMembers(collection) !== "entries")
    return DYN;
  const object = unwrap(collection).arguments[0];
  if (index === 0) return keysOf(object);
  return index === 1
    ? { k: "mem", o: lower(object, st, depth + 1), p: "*" }
    : DYN;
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

/** What the parameter at `index` of a parameterised test's callback stands for. */
function fromTable(
  { table, spread }: { table: Node; spread: boolean },
  param: Node,
  index: number,
  name: string,
  st: LowerState,
  depth: number,
): Sym {
  const pick = (cells: Sym): Sym => {
    if (param.type === "Identifier") return cells;
    const key = patternKey(param, name);
    return key === undefined ? DYN : { k: "mem", o: cells, p: key };
  };

  if (table.type === "TaggedTemplateExpression") {
    // The first line names the columns; every `${...}` after it is one cell
    if (index !== 0) return DYN;
    const headers: string[] = (table.quasi.quasis[0]?.value.raw ?? "")
      .split("|")
      .map((header: string) => header.trim());
    const columns: Record<string, Sym> = {};
    headers.forEach((header, column) => {
      columns[header] = alt(
        table.quasi.expressions
          .filter((_: Node, cell: number) => cell % headers.length === column)
          .map((cell: Node) => lower(cell, st, depth + 1)),
      );
    });
    return pick({ k: "obj", ps: columns });
  }

  const rows = declared(table);
  if (rows?.type !== "ArrayExpression") {
    // A table from somewhere else: its rows are only safe to read by key
    return index === 0 && param.type !== "Identifier"
      ? pick(lower(table, st, depth + 1))
      : DYN;
  }
  const items: Node[] = rows.elements.filter(Boolean).map(unwrap);
  const tuples = items.every((row) => row.type === "ArrayExpression");
  if (tuples && spread) {
    return pick(
      alt(
        items.map((row) =>
          row.elements[index] ? lower(row.elements[index], st, depth + 1) : DYN,
        ),
      ),
    );
  }
  if (index !== 0 || tuples) return DYN;
  return pick(alt(items.map((row) => lower(row, st, depth + 1))));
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
    if (table) return fromTable(table, param, index, name, st, depth);
    const receiver = iteratedReceiver(fn, index);
    if (receiver && param.type === "ArrayPattern") {
      return fromItems(receiver, param, name, st, depth);
    }
    if (param.type === "Identifier") {
      if (receiver) return lower(receiver, st, depth + 1);
      st.fns.add(fn);
      return def
        ? { k: "par", n: name, d: lower(def, st, depth + 1) }
        : { k: "par", n: name };
    }
    const key = patternKey(param, name);
    if (key === undefined) return DYN;
    if (receiver)
      return { k: "mem", o: lower(receiver, st, depth + 1), p: key };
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
      const target = scope.left.declarations[0].id;
      if (target.type === "Identifier")
        return lower(scope.right, st, depth + 1);
      return fromItems(scope.right, target, name, st, depth);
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

/** The name call sites use for this function, if it has one we can match on. */
function helperIdentity(
  fn: Node,
): { n: string; st: HelperDef["st"]; off: number; top: boolean } | undefined {
  const parent = fn.parent;
  if (fn.type === "FunctionDeclaration" && fn.id) {
    return { n: fn.id.name, st: "bare", off: 0, top: isTopLevel(fn) };
  }
  if (!parent) return undefined;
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
    return { n: name, st: "member", off: 0, top: false };
  }
  if (
    parent.type === "MethodDefinition" &&
    parent.kind === "method" &&
    !parent.computed
  ) {
    const name = keyName(parent.key);
    return name === undefined
      ? undefined
      : { n: name, st: "member", off: 0, top: false };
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
  if (isIgnored(parsed, node.start) || isIgnored(parsed, start)) return;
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

function collectDeclarations(program: Node, facts: ModuleFacts) {
  const specifierName = (node: Node): string => node.name ?? String(node.value);

  const declare = (statement: Node) => {
    if (statement.type === "VariableDeclaration") {
      for (const decl of statement.declarations) {
        if (decl.id.type === "Identifier" && decl.init) {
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
      const props: Record<string, Sym> = {};
      for (const member of statement.body.body) {
        if (!member.static || member.computed) continue;
        const name = keyName(member.key);
        if (name === undefined || !member.value) continue;
        if (
          member.type === "PropertyDefinition" ||
          member.type === "MethodDefinition"
        ) {
          props[name] = lower(member.value, newState(), 0);
        }
      }
      facts.decls[statement.id.name] = { k: "obj", ps: props };
    }
  };

  for (const statement of program.body) {
    switch (statement.type) {
      case "ImportDeclaration":
        if (statement.importKind === "type") break;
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

/** How often `needle` stands on its own in the file: as a whole string, or as the text of an element. */
function standalone(text: string, needle: string): number {
  let count = 0;
  for (
    let at = text.indexOf(needle);
    at !== -1;
    at = text.indexOf(needle, at + needle.length)
  ) {
    const before = text[at - 1] ?? "";
    const after = text[at + needle.length] ?? "";
    if ("'\"`>".includes(before) && "'\"`<".includes(after)) count++;
  }
  return count;
}

/**
 * The arguments of calls that take a selector, an id, a class name or text (see sinks.ts).
 * Test attributes are found wherever they are written; everything else is only read here.
 */
function collectQueries(parsed: Parsed, facts: TestFacts, sink: Sink) {
  const typed = new Set<string>();
  const lookups = new Map<string, number>();
  const queries: { node: Node; start: number; query: Query }[] = [];
  const flags = { ember: parsed.text.includes("@ember/test-helpers") };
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
          ? regexToPattern(argument.regex.pattern)
          : lower(argument, st, 0);
      if (query.as === "d") {
        if (typeof sym !== "string") continue;
        for (const part of sym.split(WILD)) {
          const text = normalizeText(part).toLowerCase();
          if (text.length > 1) typed.add(text);
        }
        continue;
      }
      if (typeof sym === "string") {
        if (!sym || isPureWildcard(sym)) continue;
        if ((query.as === "s" || query.as === "x") && !worthKeeping(sym)) {
          continue;
        }
        if (query.as === "t" && !sym.includes(WILD)) {
          lookups.set(sym, (lookups.get(sym) ?? 0) + 1);
        }
      } else if (sym.k === "dyn") {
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
  for (const [text, count] of lookups) {
    if (standalone(parsed.text, text) > count) {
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
  collectDeclarations(parsed.program, facts);
  // Plain object again so it serialises and compares like any other record
  facts.decls = { ...facts.decls };

  const callees = new Set<string>();
  for (const call of parsed.calls) {
    if (!call.arguments.length) continue;
    const callee = unwrap(call.callee);
    if (callee.type === "Identifier") callees.add(callee.name);
    else if (callee.type === "MemberExpression" && !callee.computed)
      callees.add(callee.property.name);
  }
  facts.callees = [...callees];

  const hasCss = css.marker.test(parsed.text);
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
      if (name !== undefined) facts.methods.push(name);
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
  return facts;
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
    if (!call.arguments.length) continue;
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
    register(parsed, call, start, { h: name, a: args, m: mode }, st, sink);
  }
  return { calls: sink.uses, wdefs: sink.defs };
}

/** Lowers a standalone expression (used for bound attributes in frontend templates). */
export function lowerExpression(program: Node): Sym {
  prepare(program, "");
  const statement = program.body[0];
  return statement?.type === "ExpressionStatement"
    ? lower(statement.expression, newState(), 0)
    : DYN;
}
