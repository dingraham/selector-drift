/**
 * Frontend-source extraction for ids, classes and `name` attributes.
 *
 * Like the rest of the source side this works on raw text, so one scanner covers HTML, Vue,
 * JSX, Angular, Svelte, Astro, Solid, Lit and plain scripts. It reads:
 *
 *   - attributes as written:    class="card wide"   id="save"   name="email"   id=save
 *   - attributes with holes:    class="item-{{ kind }}"   id="row-{id}"   id="tab-${n}"
 *   - bound attributes:         :class="{ active: on }"   [class.open]="x"   class:open
 *                               className={clsx('a', { b })}   :id="`row-${id}`"   [id]="x"
 *   - class helpers and DOM:    clsx(...)  cn(...)  cva(...)  classList.add(...)  .className =
 *   - stylesheets:              `.menu { }` in .css/.scss files and in <style> blocks
 *
 * What is written on an element comes out through `add`. What is only probably rendered (a
 * class a stylesheet defines, a class list held in some variable) comes out through `loose`.
 */
import { CLASS, ID } from "./kinds.js";
import { WILD, collapse, isPureWildcard } from "./sym.js";

export interface KindOptions {
  ids: boolean;
  classes: boolean;
  /** Attributes checked by value: [name in lower case, prefix of its values]. */
  names: [string, string][];
}

export interface KindEmit {
  /** A value an element carries. May contain WILD. */
  add(value: string, offset: number): void;
  /** A value that is probably rendered somewhere. May contain WILD. */
  loose(value: string): void;
}

/** Evaluates a bound expression to the strings it can produce, WILD for unknown spans. */
export type Evaluate = (expression: string) => string[];

// ---------------------------------------------------------------------------
// Reading values
// ---------------------------------------------------------------------------

/** The holes template languages leave in an attribute: {{ }}, { }, ${ }, <% %>, {% %}. */
const HOLE =
  /\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}|<%[\s\S]*?%>|\$\{[^}]*\}|\{[^{}]*\}/g;

const fillHoles = (value: string) =>
  value.includes("{") || value.includes("<%")
    ? collapse(value.replace(HOLE, WILD))
    : value;

/** What a class name may not contain. Anything else is left to the app's own conventions. */
const CLASS_TOKEN = /^[^\s"'`{}<>=;,()$\\]+$/;

function classTokens(value: string, emit: (token: string) => void) {
  for (const raw of value.split(/\s+/)) {
    if (!raw || !CLASS_TOKEN.test(raw)) continue;
    const token = collapse(raw);
    if (!isPureWildcard(token)) emit(token);
  }
}

/** Index just past the bracket that closes the one at `index`, minding strings. */
function closing(text: string, index: number, limit = 4000): number {
  let depth = 0;
  const end = Math.min(text.length, index + limit);
  for (let i = index; i < end; i++) {
    const ch = text[i]!;
    if (ch === '"' || ch === "'" || ch === "`") {
      i = skipString(text, i) - 1;
    } else if (ch === "(" || ch === "[" || ch === "{") {
      depth++;
    } else if (ch === ")" || ch === "]" || ch === "}") {
      if (--depth === 0) return i + 1;
    }
  }
  return -1;
}

function skipString(text: string, index: number): number {
  const quote = text[index];
  for (let i = index + 1; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "\\") i++;
    else if (ch === quote) return i + 1;
    else if (ch === "\n" && quote !== "`") return i;
  }
  return text.length;
}

/**
 * Reads a string or template literal. For a template, the `${...}` parts become WILD and
 * are returned too, since `btn ${on ? 'btn-on' : 'btn-off'}` names classes inside them.
 */
function readString(
  text: string,
  index: number,
): { value: string; holes: string[]; end: number } | undefined {
  const quote = text[index];
  const holes: string[] = [];
  let value = "";
  for (let i = index + 1; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "\\") {
      value += text[++i] ?? "";
    } else if (ch === quote) {
      return { value: collapse(value), holes, end: i + 1 };
    } else if (quote === "`" && ch === "$" && text[i + 1] === "{") {
      const end = closing(text, i + 1);
      if (end === -1) return undefined;
      holes.push(text.slice(i + 2, end - 1));
      value += WILD;
      i = end - 1;
    } else if (ch === "\n" && quote !== "`") {
      return undefined;
    } else {
      value += ch;
    }
  }
  return undefined;
}

const COMPARED_BEFORE =
  /(?:[=!]==?|\bcase|\bin|includes\(|startsWith\(|endsWith\()\s*$/;
const COMPARED_AFTER = /^\s*[=!]==?/;

/**
 * The class names an expression can produce: its strings, the keys of its object literals
 * and the static parts of its templates. A string that is only compared against
 * (`tab === 'home'`) is a condition, not a class.
 */
export function classesIn(expression: string, emit: (token: string) => void) {
  // "k": where an object literal expects a key, "v": inside one of its values
  const stack: string[] = [];
  const top = () => stack[stack.length - 1];
  let i = 0;
  while (i < expression.length) {
    const ch = expression[i]!;
    if (ch === '"' || ch === "'" || ch === "`") {
      const literal = readString(expression, i);
      if (!literal) {
        i++;
        continue;
      }
      const compared =
        COMPARED_BEFORE.test(expression.slice(Math.max(0, i - 12), i)) ||
        COMPARED_AFTER.test(expression.slice(literal.end, literal.end + 6));
      if (!compared) classTokens(literal.value, emit);
      for (const hole of literal.holes) classesIn(hole, emit);
      i = literal.end;
    } else if (ch === "{") {
      stack.push("k");
      i++;
    } else if (ch === "[" || ch === "(") {
      stack.push("");
      i++;
    } else if (ch === "}" || ch === "]" || ch === ")") {
      stack.pop();
      i++;
    } else if (ch === ":" && top() === "k") {
      stack[stack.length - 1] = "v";
      i++;
    } else if (ch === "," && top() === "v") {
      stack[stack.length - 1] = "k";
      i++;
    } else if (top() === "k" && /[A-Za-z_$]/.test(ch)) {
      // `{ active: isActive }`, or the shorthand `{ active }`
      const key = /^[\w$]+/.exec(expression.slice(i, i + 80))![0];
      const next = /^\s*(.?)/.exec(
        expression.slice(i + key.length, i + key.length + 20),
      )![1];
      const spread = expression.slice(Math.max(0, i - 3), i) === "...";
      if (!spread && (next === ":" || next === "," || next === "}")) emit(key);
      i += key.length;
    } else {
      i++;
    }
  }
}

// ---------------------------------------------------------------------------
// Patterns
// ---------------------------------------------------------------------------
//
// Attributes are found by walking the `=` signs of a file (see `attributes`), which costs far
// less than a regular expression per form. What is left for regular expressions are the
// forms without an `=`, and each of those starts with literal text so that it is cheap to
// look for.

/** Angular `[class.open]`, `@HostBinding('class.open')`, Svelte `class:open`. */
const ONE_CLASS =
  /\[class\.([A-Za-z_-][\w-]*)\]|@HostBinding\(\s*['"]class\.([A-Za-z_-][\w-]*)|class:([A-Za-z_-][\w-]*)/g;
/** Angular's `host: { '[class]': 'expression', '[id]': 'expression' }`. */
const HOST_KEY =
  /['"]\[(?:attr\.)?([\w-]+)\]['"]\s*:\s*(?:"([^"]*)"|'([^']*)')/g;
/** `{ class: 'a b' }` as passed to `h()`, `createElement()` or Angular's `host`. */
const KEYED_CLASS = /class(?:Name)?(['"]?)\s*:\s*(?=['"`[{])/g;
/** Calls whose arguments are class names. */
const CLASS_CALL =
  /(?:clsx|clsxm|classnames|classNames|cn|cx|cva|tv|twMerge|twJoin|classMap|classList\.add|classList\.toggle|addClass|toggleClass)\s*(?=\()/g;
/** A string that reads like a list of classes, wherever it is: 'btn btn-primary'. */
const CLASS_LIST = /(['"])([\w:./[\]%!@-]+(?: +[\w:./[\]%!@-]+){1,30})\1/g;
const CODE_LIKE = /[-_:\d]/;

/** A cheap test for "this file may name classes". */
const CLASS_HINT = /class|clsx|\b(?:cn|cx|cva|tv|twMerge|twJoin)\(/i;
const CLASS_SUFFIX = /(?:[-_]class|Class(?:Name|es)?)$/;

/** Lit's css`...` and Angular's `styles: [`...`]`. */
const INLINE_STYLES = /(?:\bcss|\bstyles\s*:\s*\[?)\s*`([^`]*)`/g;
const STYLE_BLOCK = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
const CSS_CLASS = /\.(-?[_a-zA-Z][\w-]*)/g;
const CSS_ID = /#([a-zA-Z_][\w-]*)/g;
const HEX = /^[0-9a-fA-F]{3,8}$/;
/** SCSS: `&__title`, `&--open` inside a block. */
const NESTED_SUFFIX = /&((?:__|--|-|_)[\w-]+)/g;

const SET_ATTRIBUTE = /setAttribute\(\s*(['"])([\w:-]+)\1\s*,\s*(?=['"`])/g;
/** Form libraries that put a `name` on the field they register. */
const REGISTERED = /(?:register|useField|useController)\(\s*(?=['"`])/g;
const UNQUOTED = /[^\s"'=<>`{}]+/y;

/** Characters an attribute name is written with, directive prefixes and brackets included. */
function isNameCode(code: number): boolean {
  return (
    (code >= 97 && code <= 122) || // a-z
    (code >= 65 && code <= 90) || // A-Z
    (code >= 48 && code <= 58) || // 0-9 and :
    code === 45 || // -
    code === 95 || // _
    code === 46 || // .
    code === 64 || // @
    code === 35 || // #
    code === 36 || // $
    code === 91 || // [
    code === 93 // ]
  );
}

const isWordCode = (code: number) =>
  (code >= 97 && code <= 122) ||
  (code >= 65 && code <= 90) ||
  (code >= 48 && code <= 57) ||
  code === 95 ||
  code === 36;

const isSpaceCode = (code: number) =>
  code === 32 || code === 9 || code === 10 || code === 13;

// ---------------------------------------------------------------------------
// Extraction
// ---------------------------------------------------------------------------

function stylesheet(css: string, options: KindOptions, emit: KindEmit) {
  if (options.classes) {
    for (const match of css.matchAll(CSS_CLASS)) emit.loose(CLASS + match[1]!);
    if (css.includes("&")) {
      for (const match of css.matchAll(NESTED_SUFFIX)) {
        emit.loose(CLASS + WILD + match[1]!);
      }
    }
  }
  if (options.ids && css.includes("#")) {
    for (const match of css.matchAll(CSS_ID)) {
      if (!HEX.test(match[1]!)) emit.loose(ID + match[1]!);
    }
  }
}

/**
 * Every `name=value` in the file whose name is `class`, `id` or a checked attribute, in
 * whichever way the framework at hand writes it:
 *
 *   class="a b"   :class="expr"   [class]="expr"   className={expr}   class=${expr}
 *   id="a"   id=a   :id="expr"   [id]="expr"   [attr.id]="expr"   attr.id="a-{{ n }}"
 *   el.id = 'a'   el.className = 'a b'
 */
function attributes(
  text: string,
  options: KindOptions,
  markup: boolean,
  evaluate: Evaluate,
  emit: KindEmit,
) {
  const prefixes = new Map(options.names);
  for (let eq = text.indexOf("="); eq !== -1; eq = text.indexOf("=", eq + 1)) {
    const next = text.charCodeAt(eq + 1);
    if (next === 61 || next === 62) {
      eq++; // `==` and `=>`
      continue;
    }
    let nameEnd = eq;
    const previous = text.charCodeAt(eq - 1);
    if (previous === 43) {
      nameEnd--; // `+=`
    } else if (
      previous === 33 ||
      previous === 60 ||
      previous === 62 ||
      previous === 61
    ) {
      continue; // `!=`, `<=`, `>=`, the tail of `===`
    }
    const tight = nameEnd;
    while (nameEnd > 0 && text.charCodeAt(nameEnd - 1) === 32) nameEnd--;
    let nameStart = nameEnd;
    while (nameStart > 0 && isNameCode(text.charCodeAt(nameStart - 1))) {
      nameStart--;
    }
    if (nameStart === nameEnd) continue;

    // --- Which attribute, and in which form -----------------------------------
    let name = text.slice(nameStart, nameEnd);
    // "plain": as written, "bound": the value is an expression, "member": `el.id = ...`
    let form = "plain";
    const first = name.charCodeAt(0);
    if (first === 91) {
      if (!name.endsWith("]")) continue;
      name = name.slice(name.startsWith("[attr.") ? 6 : 1, -1);
      form = "bound";
    } else if (first === 58) {
      name = name.slice(1);
      form = "bound";
    } else if (name.startsWith("v-bind:") || name.startsWith("x-bind:")) {
      name = name.slice(7);
      form = "bound";
    } else if (name.startsWith("attr.")) {
      name = name.slice(5); // Angular: attr.id="hint-{{ n }}"
    } else if (name === "class:list") {
      name = "class"; // Astro
    } else {
      const dot = name.lastIndexOf(".");
      if (dot !== -1) {
        name = name.slice(dot + 1);
        if (name !== "id" && name !== "className") continue;
        form = "member";
      }
    }

    const lower = name.toLowerCase();
    let prefix: string;
    let isClass = false;
    if (lower === "id" || lower === "for" || lower === "htmlfor") {
      // `for` and `htmlFor` name the id of the field a label belongs to
      if (!options.ids) continue;
      prefix = ID;
    } else if (
      lower.includes("class") &&
      (name === "class" ||
        name === "className" ||
        name === "ngClass" ||
        name === "classList" ||
        CLASS_SUFFIX.test(name))
    ) {
      // `class`, and the props that carry classes: `wrapperClass`, `popper-class`
      if (!options.classes) continue;
      prefix = CLASS;
      isClass = true;
    } else {
      const found = prefixes.get(lower);
      if (found === undefined || form === "member") continue;
      prefix = found;
    }

    // --- The value -------------------------------------------------------------
    let at = eq + 1;
    while (text.charCodeAt(at) === 32) at++;
    const spaced = nameEnd !== tight || at !== eq + 1;
    let ch = text[at];
    if (ch === "$" && text[at + 1] === "{") ch = text[++at]; // Lit: class=${...}

    const add = (value: string) => {
      if (value && !isPureWildcard(value)) emit.add(prefix + value, nameStart);
    };
    const addClass = (token: string) => emit.add(CLASS + token, nameStart);

    if (form === "member") {
      if (ch !== '"' && ch !== "'" && ch !== "`") continue;
      if (isClass) {
        classesIn(text.slice(at, skipString(text, at)), addClass);
      } else {
        const literal = readString(text, at);
        if (literal) add(literal.value);
      }
    } else if (ch === '"' || ch === "'") {
      const end = text.indexOf(ch, at + 1);
      if (end === -1) continue;
      const value = text.slice(at + 1, end);
      if (form === "bound") {
        if (isClass) classesIn(value, addClass);
        else for (const result of evaluate(value)) add(result);
      } else if (isClass) {
        if (value.includes("{")) {
          // class="btn {active ? 'on' : 'off'}": the holes name classes too
          for (const hole of value.match(HOLE) ?? []) classesIn(hole, addClass);
        }
        classTokens(fillHoles(value), addClass);
      } else if (!spaced && !value.includes("\n")) {
        const filled = fillHoles(value);
        // An id holds no spaces: `'?id=' + id + '&tab='` is a URL being put together
        if (prefix !== ID || !/\s/.test(filled)) add(filled);
      }
    } else if (ch === "{") {
      // JSX `className={...}`, Svelte and Astro `class={...}`
      if (form !== "plain" || (spaced && !isClass)) continue;
      const end = closing(text, at);
      if (end === -1) continue;
      const inner = text.slice(at + 1, end - 1);
      if (isClass) classesIn(inner, addClass);
      else for (const result of evaluate(inner)) add(result);
    } else if (markup && form === "plain" && !spaced) {
      // id=save, as HTML allows
      if (nameStart > 0 && !isSpaceCode(text.charCodeAt(nameStart - 1))) {
        continue;
      }
      UNQUOTED.lastIndex = at;
      const value = UNQUOTED.exec(text)?.[0];
      if (!value) continue;
      const after = text.charCodeAt(at + value.length);
      if (isSpaceCode(after) || after === 62) add(value);
    }
  }
}

/** The ways of naming a class that have no `=` in them. */
function classes(text: string, emit: KindEmit) {
  const add = (offset: number) => (token: string) =>
    emit.add(CLASS + token, offset);

  for (const match of text.matchAll(ONE_CLASS)) {
    if (match[3] === undefined) {
      emit.add(CLASS + (match[1] ?? match[2]!), match.index);
    } else if (
      match[3] !== "list" &&
      isSpaceCode(text.charCodeAt(match.index - 1))
    ) {
      emit.add(CLASS + match[3], match.index);
    }
  }
  for (const match of text.matchAll(CLASS_CALL)) {
    const before = text.charCodeAt(match.index - 1);
    const method = /^(?:classList|addClass|toggleClass)/.test(match[0]);
    // `el.classList.add(` and `$(el).addClass(` are methods; `cn(` and friends are not
    if (method ? before !== 46 : isWordCode(before) || before === 46) continue;
    const start = match.index + match[0].length;
    const end = closing(text, start);
    if (end !== -1) classesIn(text.slice(start + 1, end - 1), add(match.index));
  }
  for (const match of text.matchAll(KEYED_CLASS)) {
    let before = match.index - 1;
    if (match[1]) {
      if (text[before] !== match[1]) continue;
      before--;
    }
    const code = text.charCodeAt(before);
    if (isWordCode(code) || code === 46 || code === 45) continue;
    const start = match.index + match[0].length;
    const end =
      text[start] === "[" || text[start] === "{"
        ? closing(text, start)
        : skipString(text, start);
    if (end !== -1) classesIn(text.slice(start, end), add(match.index));
  }
  // Class lists kept in variables and lookup tables, far from any `class=`
  for (const match of text.matchAll(CLASS_LIST)) {
    if (!CODE_LIKE.test(match[2]!)) continue;
    for (const token of match[2]!.split(/ +/)) emit.loose(CLASS + token);
  }
}

/**
 * Reads ids, classes and named attributes out of one source file.
 * `style` says the file is a stylesheet; `markup` that it is HTML or a template language
 * (where `id=save` needs no quotes) and not a script.
 */
export function extractKinds(
  text: string,
  options: KindOptions,
  file: { style: boolean; markup: boolean },
  evaluate: Evaluate,
  emit: KindEmit,
) {
  if (file.style) return stylesheet(text, options, emit);

  if (text.includes("<style")) {
    for (const match of text.matchAll(STYLE_BLOCK)) {
      stylesheet(match[1]!, options, emit);
    }
  }
  if (text.includes("`") && /\b(?:css|styles)\b/.test(text)) {
    for (const match of text.matchAll(INLINE_STYLES)) {
      stylesheet(match[1]!, options, emit);
    }
  }
  attributes(text, options, file.markup, evaluate, emit);
  if (options.classes && CLASS_HINT.test(text)) classes(text, emit);

  const literalAt = (offset: number) => {
    const literal = readString(text, offset);
    return literal && !isPureWildcard(literal.value) ? literal.value : "";
  };
  const prefixes = new Map(options.names);
  if (/\bhost\s*:/.test(text)) {
    for (const match of text.matchAll(HOST_KEY)) {
      const name = match[1]!.toLowerCase();
      const expression = match[2] ?? match[3] ?? "";
      if (name === "class" || name === "ngclass") {
        if (options.classes) {
          classesIn(expression, (token) =>
            emit.add(CLASS + token, match.index),
          );
        }
        continue;
      }
      const prefix =
        name === "id" ? (options.ids ? ID : undefined) : prefixes.get(name);
      if (prefix === undefined) continue;
      for (const value of evaluate(expression)) {
        if (value && !isPureWildcard(value))
          emit.add(prefix + value, match.index);
      }
    }
  }
  const plain = prefixes.get("name");
  if (plain !== undefined && /register|useField|useController/.test(text)) {
    for (const match of text.matchAll(REGISTERED)) {
      if (isWordCode(text.charCodeAt(match.index - 1))) continue;
      const value = literalAt(match.index + match[0].length);
      if (value) emit.add(plain + value, match.index);
    }
  }
  if (text.includes("setAttribute(")) {
    for (const match of text.matchAll(SET_ATTRIBUTE)) {
      const attribute = match[2]!.toLowerCase();
      const value = literalAt(match.index + match[0].length);
      if (!value) continue;
      if (attribute === "class") {
        if (options.classes) {
          classTokens(value, (token) => emit.add(CLASS + token, match.index));
        }
      } else if (attribute === "id") {
        if (options.ids) emit.add(ID + value, match.index);
      } else {
        const prefix = prefixes.get(attribute);
        if (prefix !== undefined) emit.add(prefix + value, match.index);
      }
    }
  }
}
