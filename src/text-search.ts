/**
 * Text lookups: is the text a test looks for (`getByText('Sign in')`, `cy.contains('Save')`)
 * written anywhere in the app?
 *
 * Unlike ids and classes, text can't be collected per file ahead of time: any run of words
 * in any file may be what a test asks for. So the search runs on demand, and what keeps it
 * off the hot path is that every answer is remembered together with the file that gave it:
 *
 *   - found before, and that file hasn't changed:  still found, nothing is read
 *   - not found before:                            only files that changed since are read
 *   - never asked before, or the file changed:     every file is read, until all are found
 *
 * A text is found when a file holds it between word boundaries, whitespace aside ("exact"),
 * or, unless `--strict`, when a file holds it in another case or holds all of its words
 * ("loose": the words may be split over elements, or sit in a translation with placeholders).
 */
import { readFileSync } from "node:fs";
import type { FileEntry } from "./files.js";
import type { Tier } from "./match.js";
import { WILD } from "./sym.js";

/** needle -> "e" or "l" (the tier) followed by the file it was found in, or "" for nowhere. */
export type TextAnswers = Record<string, string>;

/** Larger files are data dumps, not something a person wrote labels in. */
const MAX_SIZE = 2_000_000;

const WORD = /[A-Za-z0-9\u00C0-\uFFFF]+/g;

function isWordCode(code: number): boolean {
  return (
    (code >= 97 && code <= 122) ||
    (code >= 65 && code <= 90) ||
    (code >= 48 && code <= 57) ||
    code >= 0xc0
  );
}

/** Does `haystack` hold `needle` as words of its own, not as part of longer ones? */
export function occurs(haystack: string, needle: string): boolean {
  const first = isWordCode(needle.charCodeAt(0));
  const last = isWordCode(needle.charCodeAt(needle.length - 1));
  for (
    let at = haystack.indexOf(needle);
    at !== -1;
    at = haystack.indexOf(needle, at + 1)
  ) {
    if (first && at > 0 && isWordCode(haystack.charCodeAt(at - 1))) continue;
    const end = at + needle.length;
    if (last && end < haystack.length && isWordCode(haystack.charCodeAt(end))) {
      continue;
    }
    return true;
  }
  return false;
}

/** Source text as a reader of the page would see it, as far as that can be told cheaply. */
export const readable = (text: string) =>
  text
    .replace(/&nbsp;|&#160;|\{\s*["'] ["']\s*\}/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ");

interface Needle {
  /** As asked, WILD included. */
  text: string;
  /** The runs of text between wildcards. */
  parts: string[];
  lowerParts: string[];
  /** Lower-cased words worth insisting on. */
  words: string[];
  /** The longest word: a file without it can't hold the text. */
  key: string;
}

function needle(text: string): Needle | undefined {
  const parts = text
    .split(WILD)
    .map((part) => part.trim())
    .filter((part) => part.length > 1);
  const all = parts.join(" ").toLowerCase().match(WORD) ?? [];
  if (!all.length) return undefined;
  // "Sign up" must not be found wherever "Sign in" is: only single letters are let go
  const long = all.filter((word) => word.length > 1);
  const words = long.length ? long : all;
  return {
    text,
    parts,
    lowerParts: parts.map((part) => part.toLowerCase()),
    words,
    key: words.reduce((a, b) => (b.length > a.length ? b : a)),
  };
}

export class TextSearch {
  /** Every answer given in this run, for the next one. */
  readonly answers: TextAnswers = {};
  private present: Set<string>;

  constructor(
    private files: FileEntry[],
    /** Files that are new or modified since the stored answers were given. */
    private changed: Set<string>,
    private stored: TextAnswers,
    private loose: boolean,
    private tick: () => void = () => {},
  ) {
    this.present = new Set(files.map((file) => file.rel));
  }

  /** The tier each text is found at, or null. */
  lookup(texts: Iterable<string>): Map<string, Tier | null> {
    const out = new Map<string, Tier | null>();
    const everywhere: Needle[] = [];
    const inChanged: Needle[] = [];
    for (const text of texts) {
      if (out.has(text)) continue;
      const parsed = needle(text);
      if (!parsed) {
        out.set(text, "loose"); // nothing in it to look for
        continue;
      }
      const stored = Object.hasOwn(this.stored, text)
        ? this.stored[text]
        : undefined;
      if (stored === undefined) {
        everywhere.push(parsed);
      } else if (stored === "") {
        out.set(text, null);
        this.answers[text] = "";
        if (this.changed.size) inChanged.push(parsed);
      } else if (
        this.present.has(stored.slice(1)) &&
        !this.changed.has(stored.slice(1))
      ) {
        out.set(text, stored[0] === "e" ? "exact" : "loose");
        this.answers[text] = stored;
      } else {
        everywhere.push(parsed);
      }
    }
    this.search(everywhere, this.files, out);
    this.search(
      inChanged,
      this.files.filter((file) => this.changed.has(file.rel)),
      out,
    );
    return out;
  }

  private search(
    needles: Needle[],
    files: FileEntry[],
    out: Map<string, Tier | null>,
  ) {
    if (!needles.length) return;
    const byKey = new Map<string, Needle[]>();
    for (const item of needles) {
      const bucket = byKey.get(item.key);
      if (bucket) bucket.push(item);
      else byKey.set(item.key, [item]);
      out.set(item.text, null);
      this.answers[item.text] = "";
    }

    for (const file of files) {
      if (!byKey.size) break;
      if (file.size > MAX_SIZE) continue;
      this.tick();
      let text: string;
      try {
        text = readFileSync(file.abs, "utf8");
      } catch {
        continue;
      }
      const lower = text.toLowerCase();
      let normal: string | undefined;
      let normalLower: string | undefined;
      let words: Set<string> | undefined;

      const tryKey = (key: string) => {
        const candidates = byKey.get(key);
        if (!candidates) return;
        for (let index = candidates.length - 1; index >= 0; index--) {
          const item = candidates[index]!;
          normal ??= readable(text);
          const haystack = normal;
          let tier: Tier | null = item.parts.every((part) =>
            occurs(haystack, part),
          )
            ? "exact"
            : null;
          if (!tier && this.loose) {
            normalLower ??= normal.toLowerCase();
            const lowered = normalLower;
            words ??= new Set(lower.match(WORD));
            const fileWords = words;
            if (
              item.lowerParts.every((part) => occurs(lowered, part)) ||
              item.words.every((word) => fileWords.has(word))
            ) {
              tier = "loose";
            }
          }
          if (!tier) continue;
          out.set(item.text, tier);
          this.answers[item.text] = tier[0] + file.rel;
          candidates.splice(index, 1);
        }
        if (!candidates.length) byKey.delete(key);
      };

      if (byKey.size <= 8) {
        // A handful of texts: look for each, rather than through every word of the file
        for (const key of [...byKey.keys()]) {
          if (lower.includes(key)) tryKey(key);
        }
      } else {
        const seen = new Set<string>();
        for (const match of lower.matchAll(WORD)) {
          const word = match[0];
          if (seen.has(word)) continue;
          seen.add(word);
          if (byKey.has(word)) tryKey(word);
        }
      }
    }
  }
}
