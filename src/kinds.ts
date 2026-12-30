/**
 * Kinds of selector.
 *
 * A checked value is a plain string all the way through the pipeline, so it can be cached,
 * compared and matched cheaply. Test-attribute values are stored as they are. Every other kind
 * carries a one-character prefix from the Unicode private-use area (like `WILD`), which keeps
 * the kinds apart without a second data structure: an id `save` never equals a test id `save`.
 */
import { WILD } from "./sym.js";

/** Prefix of an element id: `#save`. */
export const ID = "\uE001";
/** Prefix of a class name: `.menu`. */
export const CLASS = "\uE002";
/** Brackets the name of any other attribute: `\uE003name\uE003email` is `[name="email"]`. */
export const ATTR = "\uE003";
/** Prefix of text a test looks for: a label, a placeholder, the words on a button. */
export const TEXT = "\uE004";
/** Prefix of text a test types in. Never checked: it marks text that is data, not markup. */
export const DATA = "\uE005";

/**
 * A selector list (`a, b`) matches what either side matches, so one of them being rendered
 * is enough. Such a list travels as one value: its alternatives joined by `ANY`, and what one
 * alternative asks for (`.card .title` asks for two classes) joined by `ALL`.
 */
export const ANY = "\uE006";
export const ALL = "\uE007";

/** The alternatives of a value: one, holding the value itself, unless it is a list. */
export const alternatives = (value: string): string[][] =>
  value.includes(ANY)
    ? value.split(ANY).map((alternative) => alternative.split(ALL))
    : [[value]];

/**
 * What a list of alternatives asks for. An alternative that asks for nothing that can be
 * checked (`button`, or a part only known at runtime) is passed over, not taken as a reason to
 * let the others go: with `.save, button` the class is still looked for.
 */
export function anyOf(options: string[][]): string[] {
  const seen = new Set<string>();
  const kept: string[] = [];
  for (const option of options) {
    if (!option.length) continue;
    const joined = [...new Set(option)].sort().join(ALL);
    if (!seen.has(joined)) {
      seen.add(joined);
      kept.push(joined);
    }
  }
  if (!kept.length) return [];
  return kept.length === 1 ? kept[0]!.split(ALL) : [kept.join(ANY)];
}

export type Kind = "test-id" | "id" | "class" | "name" | "text";

/** What happens when a selector of some kind isn't found. */
export type Level = "error" | "warn" | "off";

/** The kinds that can be switched: test ids are always checked. */
export type Levels = Record<Exclude<Kind, "test-id">, Level>;

export const DEFAULT_LEVELS: Levels = {
  id: "error",
  class: "error",
  name: "error",
  // Text is as often data as it is markup, so a miss is worth a look but not a failure
  text: "warn",
};

/**
 * The attributes checked by value under the "name" kind, in lower case. Angular's
 * `formControlName` is a real attribute in the DOM, and tests select on it like on `name`.
 */
export const NAME_ATTRIBUTES = ["name", "formcontrolname"];

/** Does the value carry a kind prefix, that is, is it anything but a test id? */
export const isMarked = (value: string) => {
  const code = value.charCodeAt(0);
  return code >= 0xe001 && code <= 0xe005;
};

export function kindOf(value: string): Kind {
  switch (value[0]) {
    case ID:
      return "id";
    case CLASS:
      return "class";
    case ATTR:
      return "name";
    case TEXT:
    case DATA:
      return "text";
    default:
      return "test-id";
  }
}

/** The kind prefix of a value: empty for a test id. */
export function prefixOf(value: string): string {
  switch (value[0]) {
    case ID:
    case CLASS:
    case TEXT:
    case DATA:
      return value[0];
    case ATTR:
      return value.slice(0, value.indexOf(ATTR, 1) + 1);
    default:
      return "";
  }
}

/** The value without its kind prefix. */
export const bare = (value: string) => value.slice(prefixOf(value).length);

/** For attribute values, the attribute's name. */
export const attributeOf = (value: string) =>
  value[0] === ATTR ? value.slice(1, value.indexOf(ATTR, 1)) : undefined;

export const attributePrefix = (name: string) => ATTR + name + ATTR;

/**
 * Attributes whose name is the test id, as Ember writes them: `data-test-save`, with or
 * without a value. They are kept among the test ids as `name=value`. An element that carries
 * the attribute with no value is `data-test-save=`, and a selector that asks for the
 * attribute whatever its value is the pattern `data-test-save=*`.
 */
export const NAMED = "data-test-";
const NAMED_VALUE = /^(data-test-[^=\s]+)=([\s\S]*)$/;

/** How a value is written in reports and in config: `#save`, `.menu`, `[name="email"]`. */
export function show(value: string): string {
  // A list of alternatives: `.a | .b`, and `.card + .title | #b` where one asks for two
  if (value.includes(ANY)) {
    return alternatives(value)
      .map((option) => option.map(show).join(" + "))
      .join(" | ");
  }
  const text = bare(value).replaceAll(WILD, "*");
  if (!isMarked(value) && text.startsWith(NAMED)) {
    const named = NAMED_VALUE.exec(text);
    if (named) {
      return named[2] === "" || named[2] === "*"
        ? `[${named[1]}]`
        : `[${named[1]}="${named[2]}"]`;
    }
  }
  switch (value[0]) {
    case ID:
      return `#${text}`;
    case CLASS:
      return `.${text}`;
    case ATTR:
      return `[${attributeOf(value)}="${text}"]`;
    case TEXT:
    case DATA:
      return `"${text}"`;
    default:
      return text;
  }
}

const CONFIG_ATTRIBUTE = /^\[\s*([\w:.-]+)\s*=\s*(["']?)(.*)\2\s*\]$/;
const CONFIG_NAMED = /^\[\s*(data-test-[\w*-]+)\s*(?:=\s*(["']?)(.*)\2\s*)?\]$/;
const CONFIG_TEXT = /^"(.*)"$/s;

/**
 * Reads the notation `show` writes, as used by `extraPatterns`: `#app`, `.el-*`,
 * `[name="email"]`, `"Sign in"`, or a bare test id. `*` is a wildcard.
 */
export function encode(text: string): string {
  const named = CONFIG_NAMED.exec(text);
  if (named) {
    return `${named[1]}=${named[3] ?? "*"}`.replaceAll("*", WILD);
  }
  const attribute = CONFIG_ATTRIBUTE.exec(text);
  const quoted = CONFIG_TEXT.exec(text);
  const [prefix, value] = attribute
    ? [attributePrefix(attribute[1]!.toLowerCase()), attribute[3]!]
    : quoted
      ? [TEXT, quoted[1]!]
      : text[0] === "#"
        ? [ID, text.slice(1)]
        : text[0] === "."
          ? [CLASS, text.slice(1)]
          : ["", text];
  return prefix + value.replaceAll("*", WILD);
}

/** A noun for messages: "id", "class", ... */
export function describe(value: string): string {
  switch (kindOf(value)) {
    case "id":
      return "id";
    case "class":
      return "class";
    case "name":
      return `${attributeOf(value)} attribute`;
    case "text":
      return "text";
    default:
      return "test id";
  }
}
