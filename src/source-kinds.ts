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

export const fillHoles = (value: string) =>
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

/** Where the initializer starting at `start` ends: its `;`, or the line that completes it. */
function initializerEnd(text: string, start: number, limit = 1500): number {
  let depth = 0;
  const end = Math.min(text.length, start + limit);
  for (let i = start; i < end; i++) {
    const ch = text[i]!;
    if (ch === '"' || ch === "'" || ch === "`") {
      i = skipString(text, i) - 1;
    } else if (ch === "(" || ch === "[" || ch === "{") {
      depth++;
    } else if (ch === ")" || ch === "]" || ch === "}") {
      if (depth-- === 0) return i;
    } else if (depth === 0) {
      if (ch === ";") return i;
      if (
        ch === "\n" &&
        !/[=+?:|&,(]\s*$/.test(text.slice(Math.max(start, i - 20), i)) &&
        !/^\s*[.?:+|&]/.test(text.slice(i, i + 40))
      ) {
        return i;
      }
    }
  }
  return end;
}

/** `classes`, `this.classes`, `classes.value`, `classes()`: a class list kept under a name. */
const REFERENCE = /^\s*(?:this\.)?([A-Za-z_$][\w$]*)(?:\.value|\(\))?\s*$/;
const NOT_A_NAME = /^(?:class|className|undefined|null|true|false|props)$/;

/**
 * The classes of a bound expression. A bare name is followed to where the file declares it,
 * so `:class="classes"` finds `const classes = computed(() => ({ card: true }))`.
 */
function classesOf(
  text: string,
  expression: string,
  followed: Set<string>,
  emit: (token: string) => void,
) {
  classesIn(expression, emit);
  const name = REFERENCE.exec(expression)?.[1];
  if (!name || NOT_A_NAME.test(name) || followed.has(name)) return;
  followed.add(name);
  const id = name.replace(/\$/g, "\\$");
  // A declaration, a class field (which needs its spaces, to tell it from an attribute), or a
  // method or getter that returns the list
  const declared = new RegExp(
    `\\b(?:const|let|var)\\s+${id}\\s*(?::[^=;\\n]+)?=\\s*(?!=)` +
      `|^[ \\t]*(?:(?:public|private|protected|readonly|static)\\s+)*${id}\\s+=\\s+` +
      `|\\b${id}\\s*\\(\\)\\s*(?::[^{;\\n]+)?\\{`,
    "gm",
  );
  let seen = 0;
  for (const match of text.matchAll(declared)) {
    if (++seen > 4) break;
    const start = match.index + match[0].length;
    const end = match[0].endsWith("{")
      ? closing(text, start - 1)
      : initializerEnd(text, start);
    if (end !== -1) classesIn(text.slice(start, end), emit);
  }
}

/**
 * What a Handlebars expression can render: `concat "row-" @id` renders row-*, and
 * `if @on "open" "closed"` either of its strings.
 */
function mustache(expression: string): string[] {
  const tokens = expression.match(/"[^"]*"|'[^']*'|\([^)]*\)|\S+/g) ?? [];
  const isString = (token: string) => /^["']/.test(token);
  if (tokens[0] !== "concat") {
    return tokens.filter(isString).map((token) => token.slice(1, -1));
  }
  return [
    collapse(
      tokens
        .slice(1)
        .map((token) => (isString(token) ? token.slice(1, -1) : WILD))
        .join(""),
    ),
  ];
}

/**
 * The end of a quoted attribute value. Handlebars allows the same quote again inside its
 * braces: class="card {{if @open "is-open"}}".
 */
function quotedEnd(text: string, at: number, mustaches: boolean): number {
  const quote = text[at]!;
  let end = text.indexOf(quote, at + 1);
  if (end === -1 || !mustaches) return end;
  let from = at + 1;
  for (;;) {
    const open = text.slice(from, end).indexOf("{{");
    if (open === -1) return end;
    const close = text.indexOf("}}", from + open + 2);
    if (close === -1 || close - at > 2000) return end;
    from = close + 2;
    if (close > end) {
      end = text.indexOf(quote, from);
      if (end === -1) return -1;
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

/** The DOM's `setAttribute('id', 'a')`, and jQuery's `.attr('id', 'a')` and `.prop()`. */
const SET_ATTRIBUTE =
  /(?:setAttribute|\.attr|\.prop)\(\s*(['"])([\w:-]+)\1\s*,\s*(?=['"`])/g;
/** Angular's `host: { id: 'main' }`. */
const HOST_ID = /\bhost\s*:\s*\{[^{}]*?\bid['"]?\s*:\s*(?=['"`])/g;
/** A Pug template inside a Vue file. */
const PUG_BLOCK =
  /<template\b[^>]*\blang=["'](?:pug|jade)["'][^>]*>([\s\S]*?)<\/template>/g;
/** Pug writes ids and classes onto the tag: `form#login.card.is-open`. */
const PUG_TAG = /^[ \t]*(?:%?[A-Za-z][\w-]*)?((?:[.#][A-Za-z_-][\w-]*)+)/gm;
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
  const mustaches = text.includes("{{");
  const followed = new Set<string>();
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
      const end = quotedEnd(text, at, mustaches);
      if (end === -1) continue;
      const value = text.slice(at + 1, end);
      if (form === "bound") {
        if (isClass) classesOf(text, value, followed, addClass);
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
      if (isClass) {
        classesOf(text, inner, followed, addClass);
      } else if (inner.startsWith("{")) {
        // Handlebars: id={{concat "row-" @id}}
        for (const result of mustache(inner.slice(1, -1))) add(result);
      } else {
        for (const result of evaluate(inner)) add(result);
      }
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

/** Index of the `,` or the closing bracket that ends the expression starting at `start`. */
function valueEnd(text: string, start: number, end: number): number {
  let depth = 0;
  for (let i = start; i < end; i++) {
    const ch = text[i]!;
    if (ch === '"' || ch === "'" || ch === "`") {
      i = skipString(text, i) - 1;
    } else if (ch === "(" || ch === "[" || ch === "{") {
      depth++;
    } else if (ch === ")" || ch === "]" || ch === "}") {
      if (depth-- === 0) return i;
    } else if (ch === "," && depth === 0) {
      return i;
    }
  }
  return end;
}

/** The `key: value` pairs of the object literal that opens at `open`, values as written. */
function entries(text: string, open: number): [string, string][] {
  const pairs: [string, string][] = [];
  const end = closing(text, open);
  if (end === -1) return pairs;
  const last = end - 1;
  let i = open + 1;
  while (i < last) {
    const ch = text[i]!;
    if (ch === "," || isSpaceCode(text.charCodeAt(i))) {
      i++;
      continue;
    }
    let key: string | undefined;
    let after = i;
    if (ch === '"' || ch === "'") {
      after = skipString(text, i);
      key = text.slice(i + 1, after - 1);
    } else {
      key = /^[A-Za-z_$][\w$]*/.exec(text.slice(i, i + 80))?.[0];
      if (key) after = i + key.length;
    }
    if (key === undefined) {
      i = valueEnd(text, i, last) + 1; // a spread or a computed key
      continue;
    }
    while (after < last && isSpaceCode(text.charCodeAt(after))) after++;
    if (text[after] === ":") {
      const stop = valueEnd(text, after + 1, last);
      pairs.push([key, text.slice(after + 1, stop).trim()]);
      i = stop + 1;
    } else {
      // `{ id }` is `{ id: id }`; anything else is a method
      if (after >= last || text[after] === ",") pairs.push([key, key]);
      i = valueEnd(text, after, last) + 1;
    }
  }
  return pairs;
}

/** Calls that take the attributes of an element as an object. */
const ATTRIBUTE_CALL =
  /(?:\bcreateElement|\bh|\b_?jsxs?|\bjsxDEV|\.attr|\.prop|\bObject\.assign|(?:\$|\bjQuery)(?=\(\s*['"`]<))\s*\(/g;
const ATTRIBUTE_HINT =
  /createElement|\bh\(|jsxs?\(|jsxDEV\(|\.attr\(|\.prop\(|Object\.assign\(|(?:\$|jQuery)\(\s*['"`]</;
/** `{...props}` on a tag. */
const SPREAD = /\{\s*\.\.\.\s*([A-Za-z_$][\w$]*)\s*\}/g;
/** Vue's `v-bind="props"` and `v-bind="{ id: 'main' }"`. */
const BOUND_OBJECT = /\bv-bind\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
/** Svelte and Astro: `{id}` on a tag is `id={id}`. */
const SHORTHAND = /\{(id|name)\}/g;
/** Words after which `{` opens an object, not an attribute. */
const NOT_A_TAG =
  /\b(?:return|typeof|case|in|of|yield|await|default|throw|new|void|delete|do|else)$/;
/** Where Vue 2's render functions keep the attributes. */
const NESTED_ATTRIBUTES = /^(?:attrs|props|domProps)$/;
const PLAIN_STRING = /^(['"])([^'"\\\n]*)\1$/;

/**
 * Attributes handed over as an object instead of written on a tag:
 *
 *   createElement('div', { id: 'main' })   h('div', { class: 'card' })   $el.attr({ id: 'a' })
 *   <input {...field} />, with `const field = { id: 'email', name: 'email' }` above
 *   v-bind="{ id: 'main' }"   <input {id} />
 */
function objects(
  text: string,
  options: KindOptions,
  markup: boolean,
  evaluate: Evaluate,
  emit: KindEmit,
) {
  const prefixes = new Map(options.names);
  const read = (
    source: string,
    open: number,
    offset: number,
    nested = false,
  ) => {
    for (const [key, value] of entries(source, open)) {
      const lower = key.toLowerCase();
      if (lower === "class" || lower === "classname") {
        if (options.classes) {
          classesIn(value, (token) => emit.add(CLASS + token, offset));
        }
        continue;
      }
      const isId = lower === "id" || lower === "for" || lower === "htmlfor";
      const prefix = isId
        ? options.ids
          ? ID
          : undefined
        : prefixes.get(lower);
      if (prefix === undefined) {
        if (!nested && NESTED_ATTRIBUTES.test(key) && value[0] === "{") {
          read(value, 0, offset, true);
        }
        continue;
      }
      const plain = PLAIN_STRING.exec(value);
      for (const result of plain ? [plain[2]!] : evaluate(value)) {
        if (result && !isPureWildcard(result) && !/\s/.test(result)) {
          emit.add(prefix + result, offset);
        }
      }
    }
  };
  /** Reads the object a name was declared as: `const field = { ... }`. */
  const readDeclared = (name: string, offset: number) => {
    const id = name.replace(/\$/g, "\\$");
    const declared = new RegExp(
      `\\b(?:const|let|var)\\s+${id}\\s*(?::[^=;\\n]+)?=\\s*` +
        // ...possibly wrapped: reactive({ ... }), computed(() => ({ ... }))
        `(?:[\\w$.]+\\(\\s*)?(?:\\(\\s*\\)\\s*=>\\s*\\(?\\s*)?(?=\\{)`,
    ).exec(text);
    if (declared) read(text, declared.index + declared[0].length, offset);
  };

  if (ATTRIBUTE_HINT.test(text)) {
    for (const match of text.matchAll(ATTRIBUTE_CALL)) {
      const before = text.charCodeAt(match.index - 1);
      // `h(` is Vue's and Preact's; `this.h(` and `graph(` are something else
      if (match[0][0] === "h" && (before === 46 || before === 36)) continue;
      const paren = match.index + match[0].length - 1;
      // The tag or the target comes first, the attributes right after. Where the call ends
      // is not looked for: the children of a render function can run for pages
      const limit = Math.min(text.length, paren + 4000);
      let at = paren + 1;
      for (let argument = 0; argument < 3 && at < limit; argument++) {
        while (isSpaceCode(text.charCodeAt(at))) at++;
        if (text[at] === "{") read(text, at, match.index);
        const stop = valueEnd(text, at, limit);
        // Anything but a comma closes the call
        if (text[stop] !== ",") break;
        at = stop + 1;
      }
    }
  }
  if (text.includes("...")) {
    for (const match of text.matchAll(SPREAD)) {
      let i = match.index - 1;
      while (i >= 0 && isSpaceCode(text.charCodeAt(i))) i--;
      const code = text.charCodeAt(i);
      // On a tag, what comes before is the tag's name or the end of another attribute
      const onTag =
        code === 34 ||
        code === 39 ||
        code === 125 ||
        ((isWordCode(code) || code === 45) &&
          !NOT_A_TAG.test(text.slice(Math.max(0, i - 10), i + 1)));
      if (onTag) readDeclared(match[1]!, match.index);
    }
  }
  if (text.includes("v-bind=") || text.includes("v-bind =")) {
    for (const match of text.matchAll(BOUND_OBJECT)) {
      const value = (match[1] ?? match[2] ?? "").trim();
      if (value[0] === "{") read(value, 0, match.index);
      else if (/^[A-Za-z_$][\w$]*$/.test(value))
        readDeclared(value, match.index);
    }
  }
  if (markup && (text.includes("{id}") || text.includes("{name}"))) {
    for (const match of text.matchAll(SHORTHAND)) {
      const prefix =
        match[1] === "id"
          ? options.ids
            ? ID
            : undefined
          : prefixes.get("name");
      // Between a `<` and its `>`: an attribute, not text
      if (
        prefix === undefined ||
        text.lastIndexOf("<", match.index) < text.lastIndexOf(">", match.index)
      ) {
        continue;
      }
      for (const result of evaluate(match[1]!)) {
        if (result && !isPureWildcard(result) && !/\s/.test(result)) {
          emit.add(prefix + result, match.index);
        }
      }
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
// ---------------------------------------------------------------------------
// Server-side form helpers
// ---------------------------------------------------------------------------

/** Rails: `f.text_field :email`, `form.select :role`, `f.label :email`. */
const RAILS_FIELD =
  /\b[a-z_]\w*\.([a-z_]+_field|text_area|rich_text_area|check_box|radio_button|(?:[a-z_]+_)?select|label|input|association)\s*\(?\s*:([a-z_]\w*)/g;
/** Rails: `text_field_tag :q`, `check_box_tag 'accept'`. */
const RAILS_TAG =
  /\b(?:[a-z_]+_field|text_area|check_box|radio_button|select|label)_tag\s*\(?\s*(?::([a-z_]\w*)|(['"])([\w[\]-]+)\2)/g;
/** Rails: `form_for @user`, `simple_form_for [:admin, @user]`. */
const RAILS_FORM =
  /\b(?:simple_|semantic_|bootstrap_)?form_for\s*\(?\s*(?:\[[^\]\n]*,\s*)?[@:]?([a-z_]\w*)/g;
/** Django, Jinja and Twig: what stands between `{{ }}` or `{% %}`. */
const TEMPLATE_TAG = /\{[{%]([^\n]{0,300}?)[}%]\}/g;
/** `form.email`, `login_form.email.label_tag`, `form_row(signupForm.email)`. */
const FORM_FIELD = /\b[A-Za-z_]*form[A-Za-z_]*\.([a-z_]\w*)/gi;
/** What a form has that is not a field. */
const NOT_A_FIELD =
  /^(?:as_\w+|errors|non_field_errors|media|fields|visible_fields|hidden_fields|management_form|cleaned_data|instance|is_valid|is_bound|is_multipart|hidden_tag|vars|helper|forms|empty_form|prefix|data)$/;
/** A form written out whole: `{{ form }}`, `{{ form.as_p }}`, `{{ form|crispy }}`. */
const WHOLE_FORM =
  /^\s*(?:[A-Za-z_]*form[A-Za-z_]*\s*(?:\.as_\w+\s*)?(?:\|[^}]*)?$|(?:crispy|bootstrap_form|render_form)\b|for\s+\w+\s+in\s+[A-Za-z_]*form[A-Za-z_]*\s*$)/i;
/** ASP.NET: `asp-for="Input.Email"`, `Html.TextBoxFor(m => m.Email)`, `Html.TextBox("Email")`. */
const ASP_FOR = /\basp-for\s*=\s*["']@?(?:Model\.)?([A-Za-z_][\w.]*)["']/g;
const HTML_FOR =
  /\bHtml\.\w+For\(\s*\(?\s*\w+\s*\)?\s*=>\s*\w+\.([A-Za-z_][\w.]*)|\bHtml\.(?:TextBox|Password|TextArea|CheckBox|RadioButton|DropDownList|ListBox|Hidden|Editor|Label)\(\s*"([A-Za-z_][\w.]*)"/g;
/** Laravel Collective: `Form::text('email')`. */
const LARAVEL_FORM =
  /\bForm::(?:text|email|password|textarea|select|checkbox|radio|number|date|file|hidden|tel|url|search|label)\(\s*(['"])([\w[\].-]+)\1/g;

/**
 * A server-side form helper writes the id and the name of its field itself, so no template
 * holds them. What each one renders:
 *
 *   Rails     f.text_field :email           id="user_email"    name="user[email]"
 *             text_field_tag :q             id="q"             name="q"
 *             form_for @user                id="new_user" or "edit_user_5", and the classes
 *   Django    {{ form.email }}              id="id_email"      name="email"
 *   WTForms   {{ form.email() }}            id="email"         name="email"
 *   Symfony   {{ form_row(form.email) }}    id="signup_email"  name="signup[email]"
 *   ASP.NET   asp-for="Input.Email"         id="Input_Email"   name="Input.Email"
 *   Laravel   Form::text('email')           id="email"         name="email"
 *
 * What a Rails or a Symfony form is a form of is not known here, so that part is a wildcard.
 * A form written out whole (`{{ form.as_p }}`) names no field: its ids are only known to
 * start the way Django starts them, and its names not at all.
 */
function formHelpers(
  text: string,
  options: KindOptions,
  pug: boolean,
  emit: KindEmit,
) {
  const plain = new Map(options.names).get("name");
  const id = (value: string, offset: number) => {
    if (options.ids) emit.add(ID + value, offset);
  };
  const name = (value: string, offset: number) => {
    if (plain !== undefined) emit.add(plain + value, offset);
  };

  if (pug || text.includes("<%")) {
    for (const match of text.matchAll(RAILS_FIELD)) {
      const field = match[2]!;
      // A radio button's id ends with its value: user_plan_pro
      id(
        match[1] === "radio_button"
          ? `${WILD}_${field}_${WILD}`
          : `${WILD}_${field}`,
        match.index,
      );
      id(field, match.index);
      name(`${WILD}[${field}]${WILD}`, match.index);
      name(field, match.index);
    }
    for (const match of text.matchAll(RAILS_TAG)) {
      const field = match[1] ?? match[3]!;
      // The id of `user[email]` is `user_email`
      id(field.replace(/\]\[|\[/g, "_").replace(/\]/g, ""), match.index);
      name(field, match.index);
    }
    for (const match of text.matchAll(RAILS_FORM)) {
      const model = match[1]!;
      id(`new_${model}`, match.index);
      id(`edit_${model}_${WILD}`, match.index);
      if (options.classes) {
        emit.add(`${CLASS}new_${model}`, match.index);
        emit.add(`${CLASS}edit_${model}`, match.index);
      }
    }
  }

  if (text.includes("{{") || text.includes("{%")) {
    for (const tag of text.matchAll(TEMPLATE_TAG)) {
      const inside = tag[1]!;
      if (!/form/i.test(inside)) continue;
      if (WHOLE_FORM.test(inside)) {
        if (options.ids) emit.loose(`${ID}id_${WILD}`);
        continue;
      }
      for (const match of inside.matchAll(FORM_FIELD)) {
        const field = match[1]!;
        if (NOT_A_FIELD.test(field)) continue;
        const offset = tag.index + match.index;
        id(`id_${field}`, offset);
        id(field, offset);
        id(`${WILD}_${field}`, offset);
        name(field, offset);
        name(`${WILD}[${field}]`, offset);
      }
    }
  }

  if (text.includes("asp-for") || text.includes("Html.")) {
    const model = (path: string, offset: number) => {
      id(path.replace(/\./g, "_"), offset);
      name(path, offset);
    };
    for (const match of text.matchAll(ASP_FOR)) model(match[1]!, match.index);
    for (const match of text.matchAll(HTML_FOR)) {
      model(match[1] ?? match[2]!, match.index);
    }
  }

  if (text.includes("Form::")) {
    for (const match of text.matchAll(LARAVEL_FORM)) {
      id(match[2]!.replace(/\]\[|\[/g, "_").replace(/\]/g, ""), match.index);
      name(match[2]!, match.index);
    }
  }
}

// ---------------------------------------------------------------------------
// Server-side form classes
// ---------------------------------------------------------------------------

/** Python: a class, and in brackets what it is a class of. */
const PY_CLASS = /^([ \t]*)class[ \t]+\w+[ \t]*(?:\(([^)]*)\))?[ \t]*:/gm;
/** Classes with fields that no form renders: an API's, a document store's. */
const NOT_A_FORM = /Serializer|Schema\b|ObjectType|Document\b/;
/** `email = forms.EmailField(`, `author = models.ForeignKey(`, `phones = FieldList(`. */
const PY_FIELD =
  /^[ \t]+([a-z_]\w*)[ \t]*(?::[^=\n]+)?=[ \t]*((?:\w+\.)*)([A-Z]\w*)\(/gm;
const FIELD_CLASS = /^(?:\w+Field|ForeignKey|FieldList)$/;
/** django-filter: `price = django_filters.NumberFilter()`, whose form is its filters. */
const FILTER_CLASS = /^\w+Filter$/;
/** The fields of a form made from a model: `fields = ["title", "body"]`, and in the admin. */
const PY_FIELD_LIST =
  /(?:^[ \t]+fields|["']fields["'])[ \t]*[=:][ \t]*(?=[[(])/gm;
/**
 * Which fields get their own widget or label: `widgets = {"body": Textarea}`. A set of filters
 * lists its fields the same way, with the lookups of each: `fields = {"price": ["lt", "gt"]}`.
 */
const PY_FIELD_MAP =
  /^[ \t]+(widgets|labels|help_texts|field_classes|fields)[ \t]*=[ \t]*(?=\{)/gm;
const PY_KEY = /(['"])([a-z_]\w*)\1[ \t]*:/g;
const PY_STRING = /(['"])([a-z_]\w*)\1/g;
/** A field added when the form is made: `self.fields["captcha"] = ...`. */
const PY_ADDED = /\bfields\[(['"])([a-z_]\w*)\1\][ \t]*=([^\n]*)/g;
/** A widget that renders one element per choice or part, each with an id of its own. */
const MANY_ELEMENTS =
  /Radio|CheckboxSelectMultiple|MultiCheckbox|Split|MultiWidget|MultiValue|SelectDateWidget|FieldList|Range/;
/** django-crispy-forms: what a form's helper and its layout put on the page. */
const CRISPY_ATTRIBUTE =
  /\b(css_class|css_id|form_class|form_id)[ \t]*=[ \t]*(?:"([^"\n]*)"|'([^'\n]*)')/g;
/** Its buttons: `Submit("save", "Save")` renders `name="save"` and `id="submit-id-save"`. */
const CRISPY_BUTTON = /\b(Submit|Button|Reset)\(\s*(['"])([a-z_][\w-]*)\2/g;
/**
 * Forms a project uses without declaring them: Django's own sign-in pages, its admin, and
 * django-allauth. Told by what a project that uses them names.
 */
const KNOWN_FORMS: [RegExp, string[]][] = [
  [
    /\b(?:AuthenticationForm|LoginView)\b|django\.contrib\.auth\.urls|\badmin\.site\.urls\b/,
    ["username", "password"],
  ],
  [/\b(?:Base)?UserCreationForm\b/, ["username", "password1", "password2"]],
  [
    /\bPasswordChange(?:Form|View)\b|django\.contrib\.auth\.urls/,
    ["old_password", "new_password1", "new_password2"],
  ],
  [/\bPasswordReset(?:Form|View)\b|django\.contrib\.auth\.urls/, ["email"]],
  [
    /\b(?:SetPasswordForm|PasswordResetConfirmView)\b|django\.contrib\.auth\.urls/,
    ["new_password1", "new_password2"],
  ],
  [
    /\ballauth\b/,
    [
      "login",
      "password",
      "remember",
      "email",
      "username",
      "password1",
      "password2",
      "oldpassword",
      "code",
    ],
  ],
];
/** What a widget is told to put on its element: `attrs={"class": "wide", "id": "email"}`. */
const PY_ATTRS = /\battrs[ \t]*(?:=|:|\.update\()[ \t]*(?=\{)/g;
/** The same, one at a time: `widget.attrs["class"] = "wide"`. */
const PY_ATTR_SET =
  /\battrs\[(['"])(class|id)\1\][ \t]*\+?=[ \t]*(['"])([^'"\n]*)\3/g;
/** Symfony: `'attr' => ['class' => 'wide']`, and `row_attr` and `label_attr` beside it. */
const PHP_ATTRS = /(['"])(?:\w+_)?attr\1\s*=>\s*(?=\[)/g;
const ATTR_ENTRY =
  /(['"])(class|id)\1\s*(?::|=>)\s*(?:"([^"\n]*)"|'([^'\n]*)')/g;
/** Symfony: a form type, or a form built where it is used. */
const PHP_FORM =
  /FormBuilderInterface|AbstractType|createFormBuilder|FormFactoryInterface|FormMapper/;
const PHP_ADD = /->add\(\s*(['"])([A-Za-z_]\w*)\1([^\n]*)/g;
/** A script of classes, as opposed to a page with PHP in it. */
const isPhpClass = (text: string) =>
  text.trimStart().startsWith("<?php") && !text.includes("?>");

/**
 * A form written out whole (`{{ form.as_p }}`, `{{ form(form) }}`) names no field where it is
 * rendered: the fields are those of the class the form is made from. What each one renders:
 *
 *   Django    email = forms.EmailField()         id="id_email"         name="email"
 *             fields = ["title"]  (a model's)    id="id_title"         name="title"
 *             with a prefix, or in a formset     id="id_form-0-email"  name="form-0-email"
 *             a radio for each choice            id="id_plan_0"        name="plan"
 *   WTForms   email = StringField()              id="email"            name="email"
 *   Symfony   ->add('email', EmailType::class)   id="signup_email"     name="signup[email]"
 *
 * A model's fields are all taken to be rendered: which of them `fields = "__all__"` leaves
 * out is not looked into.
 */
function formClasses(
  text: string,
  options: KindOptions,
  language: "python" | "php",
  emit: KindEmit,
) {
  const plain = new Map(options.names).get("name");
  const id = (value: string, offset: number) => {
    if (options.ids) emit.add(ID + value, offset);
  };
  const name = (value: string, offset: number) => {
    if (plain !== undefined) emit.add(plain + value, offset);
  };
  /** What stands between the bracket at `open` and the one that closes it. */
  const bracketed = (open: number) => {
    const end = closing(text, open);
    return end === -1 ? "" : text.slice(open + 1, end - 1);
  };
  /** The same, with what stands in brackets of its own blanked out. */
  const topLevel = (inside: string) => {
    let out = "";
    let depth = 0;
    for (let i = 0; i < inside.length; i++) {
      const ch = inside[i]!;
      if (ch === '"' || ch === "'") {
        const end = skipString(inside, i);
        out += depth ? " ".repeat(end - i) : inside.slice(i, end);
        i = end - 1;
        continue;
      }
      if (ch === ")" || ch === "]" || ch === "}") depth--;
      out += depth > 0 ? " " : ch;
      if (ch === "(" || ch === "[" || ch === "{") depth++;
    }
    return out;
  };
  const attribute = (kind: string, value: string, offset: number) => {
    if (kind === "id") {
      if (value && !/\s/.test(value)) id(value, offset);
    } else if (options.classes) {
      classTokens(value, (token) => emit.add(CLASS + token, offset));
    }
  };
  const attributesIn = (lists: RegExp) => {
    for (const match of text.matchAll(lists)) {
      const given = bracketed(match.index + match[0].length);
      for (const entry of given.matchAll(ATTR_ENTRY)) {
        attribute(entry[2]!, entry[3] ?? entry[4] ?? "", match.index);
      }
    }
  };

  if (language === "php") {
    if (!PHP_FORM.test(text)) return;
    if (text.includes("attr")) attributesIn(PHP_ATTRS);
    for (const match of text.matchAll(PHP_ADD)) {
      const field = match[2]!;
      // What the form is a form of comes first: signup_email, signup[email]
      id(`${WILD}_${field}`, match.index);
      id(field, match.index);
      if (/Collection|Choice|Entity|Repeated|Enum/.test(match[3]!)) {
        id(`${WILD}_${field}_${WILD}`, match.index);
      }
      name(`${WILD}[${field}]${WILD}`, match.index);
      name(field, match.index);
    }
    return;
  }

  const wtforms = /\b(?:wtforms|flask_wtf)\b/.test(text);
  const django = !wtforms || /\bdjango\b/.test(text);
  /** `made`: what the field is made with, which says whether it renders several elements. */
  const field = (value: string, offset: number, made = "") => {
    const many = MANY_ELEMENTS.test(made);
    if (django) {
      id(`id_${value}`, offset);
      id(`id_${WILD}-${value}`, offset);
      if (many) {
        id(`id_${value}_${WILD}`, offset);
        name(`${value}_${WILD}`, offset);
      }
    }
    if (wtforms) {
      id(value, offset);
      id(`${WILD}-${value}`, offset);
      if (many) {
        id(`${value}-${WILD}`, offset);
        name(`${value}-${WILD}`, offset);
      }
    }
    name(value, offset);
    name(`${WILD}-${value}`, offset);
  };

  // Where a class that renders no form starts and ends
  const skipped: [number, number][] = [];
  if (NOT_A_FORM.test(text)) {
    for (const match of text.matchAll(PY_CLASS)) {
      if (!NOT_A_FORM.test(match[2] ?? "")) continue;
      // It ends where a line starts no deeper than the class did
      const outside = new RegExp(`^[ \\t]{0,${match[1]!.length}}\\S`, "gm");
      outside.lastIndex = match.index + match[0].length;
      skipped.push([match.index, outside.exec(text)?.index ?? text.length]);
    }
  }
  const inForm = (offset: number) =>
    !skipped.some(([from, to]) => offset > from && offset < to);

  if (text.includes("attrs")) {
    attributesIn(PY_ATTRS);
    for (const match of text.matchAll(PY_ATTR_SET)) {
      attribute(match[2]!, match[4]!, match.index);
    }
  }

  if (text.includes("css_") || text.includes("form_")) {
    for (const match of text.matchAll(CRISPY_ATTRIBUTE)) {
      attribute(
        match[1]!.endsWith("id") ? "id" : "class",
        match[2] ?? match[3] ?? "",
        match.index,
      );
    }
  }
  if (text.includes("crispy_forms")) {
    for (const match of text.matchAll(CRISPY_BUTTON)) {
      name(match[3]!, match.index);
      id(`${match[1]!.toLowerCase()}-id-${match[3]!}`, match.index);
    }
  }

  const filters = text.includes("django_filters");
  if (text.includes("Field(") || text.includes("ForeignKey(") || filters) {
    for (const match of text.matchAll(PY_FIELD)) {
      const made = match[3]!;
      if (!FIELD_CLASS.test(made) && !(filters && FILTER_CLASS.test(made))) {
        continue;
      }
      if (match[2] === "serializers.") continue;
      if (!inForm(match.index)) continue;
      // The widget is named in the call
      const call = match.index + match[0].length - 1;
      field(match[1]!, match.index, match[3]! + bracketed(call));
    }
  }
  if (text.includes("fields")) {
    // Which widget a model's field gets is said where the form is declared, if anywhere
    for (const match of text.matchAll(PY_FIELD_LIST)) {
      if (!inForm(match.index)) continue;
      const list = bracketed(match.index + match[0].length);
      for (const item of list.matchAll(PY_STRING)) field(item[2]!, match.index);
    }
    for (const match of text.matchAll(PY_ADDED)) {
      if (inForm(match.index)) field(match[2]!, match.index, match[3]);
    }
  }
  if (/\b(?:widgets|labels|help_texts|field_classes|fields)\b/.test(text)) {
    for (const match of text.matchAll(PY_FIELD_MAP)) {
      if (!inForm(match.index)) continue;
      // Only its own keys are fields: `attrs={"rows": 4}` further in is a widget's
      const map = topLevel(bracketed(match.index + match[0].length));
      const keys = [...map.matchAll(PY_KEY)];
      keys.forEach((key, index) => {
        if (match[1] === "fields") {
          // One element for each lookup: price, price__lt, price__gt
          field(key[2]!, match.index);
          field(`${key[2]!}__${WILD}`, match.index);
          return;
        }
        // Up to the next key is what this one is given
        const given = map.slice(key.index, keys[index + 1]?.index);
        field(key[2]!, match.index, given);
      });
    }
  }
  if (/auth|admin/.test(text)) {
    for (const [uses, fields] of KNOWN_FORMS) {
      const at = uses.exec(text);
      if (at) for (const known of fields) field(known, at.index);
    }
  }
}

export function extractKinds(
  text: string,
  options: KindOptions,
  file: {
    style: boolean;
    markup: boolean;
    pug?: boolean;
    forms?: "python" | "php";
  },
  evaluate: Evaluate,
  emit: KindEmit,
) {
  if (file.style) return stylesheet(text, options, emit);
  // Code that renders nothing itself: only the forms it declares are read
  if (file.forms === "python" || (file.forms === "php" && isPhpClass(text))) {
    return formClasses(text, options, file.forms, emit);
  }

  const pug = (template: string, offset: number) => {
    for (const match of template.matchAll(PUG_TAG)) {
      for (const [token] of match[1]!.matchAll(/[.#][\w-]+/g)) {
        const isId = token[0] === "#";
        if (isId ? options.ids : options.classes) {
          emit.add((isId ? ID : CLASS) + token.slice(1), offset + match.index);
        }
      }
    }
  };
  if (file.pug) pug(text, 0);
  else if (text.includes('lang="pug"') || text.includes("lang='pug'")) {
    for (const match of text.matchAll(PUG_BLOCK)) pug(match[1]!, match.index);
  }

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
  objects(text, options, file.markup, evaluate, emit);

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
    if (options.ids) {
      for (const match of text.matchAll(HOST_ID)) {
        const value = literalAt(match.index + match[0].length);
        if (value) emit.add(ID + value, match.index);
      }
    }
  }
  if (file.markup) formHelpers(text, options, file.pug === true, emit);
  const plain = prefixes.get("name");
  if (plain !== undefined && /register|useField|useController/.test(text)) {
    for (const match of text.matchAll(REGISTERED)) {
      if (isWordCode(text.charCodeAt(match.index - 1))) continue;
      const value = literalAt(match.index + match[0].length);
      if (value) emit.add(plain + value, match.index);
    }
  }
  if (/setAttribute\(|\.attr\(|\.prop\(/.test(text)) {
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
