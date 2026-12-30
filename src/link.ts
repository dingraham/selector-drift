/**
 * Link step: combines the per-file facts of every test file and works out which attribute
 * values each use site asks for.
 */
import { extractAttrValues, type CssMatchers } from "./css.js";
import type { Body, HelperDef, TestFacts } from "./extract-tests.js";
import {
  selectorParts,
  textParts,
  valueParts,
  type Parts,
  type Wanted,
} from "./selector.js";
import {
  Linker,
  WILD,
  isPureWildcard,
  type Ctx,
  type Transform,
} from "./sym.js";

export interface ConfiguredHelper {
  name: string;
  /** Index of the argument holding the attribute value. */
  arg: number;
}

interface LocatedDef extends HelperDef {
  file: string;
}

const MAX_HELPER_DEPTH = 12;

const CONTAINER_FIRST = /^(?:get|query|find)(?:All)?ByTestId$/;

/** With nothing wanted, calls that take a selector are passed over. */
const NOTHING_WANTED: Wanted = {
  ids: false,
  classes: false,
  text: false,
  loose: false,
  attributes: new Map(),
  named: new Map(),
};
const NO_PARTS: Parts = { values: [], dynamic: false };

export class UseResolver {
  private linker: Linker;
  private defs = new Map<string, LocatedDef[]>();
  private methodCounts = new Map<string, number>();
  private configured = new Map<string, ConfiguredHelper>();

  constructor(
    files: Map<string, TestFacts>,
    private css: CssMatchers,
    helpers: ConfiguredHelper[],
    transforms: Record<string, Transform>,
    private want: Wanted = NOTHING_WANTED,
  ) {
    this.linker = new Linker(files, transforms);
    for (const helper of helpers) this.configured.set(helper.name, helper);
    for (const [file, facts] of files) {
      for (const def of [...facts.defs, ...facts.wdefs]) {
        const list = this.defs.get(def.n);
        if (list) list.push({ ...def, file });
        else this.defs.set(def.n, [{ ...def, file }]);
      }
      for (const name of facts.methods) {
        this.methodCounts.set(name, (this.methodCounts.get(name) ?? 0) + 1);
      }
    }
  }

  /** Every helper name worth looking for at call sites. */
  helperNames(): Set<string> {
    return new Set([...this.configured.keys(), ...this.defs.keys()]);
  }

  /**
   * The attribute values a use site asks for, with WILD for unknown spans.
   * `null` means the call turned out not to be a selector helper at all.
   */
  resolve(body: Body, file: string): string[] | null {
    const values = this.evaluate(body, { file, env: null }, 0);
    return values && [...new Set(values)];
  }

  private evaluate(body: Body, ctx: Ctx, depth: number): string[] | null {
    if (depth > MAX_HELPER_DEPTH) return [WILD];
    if ("v" in body) return body.v;
    if ("css" in body) {
      return this.linker
        .strings(body.css, ctx, depth)
        .flatMap((css) => extractAttrValues(css, this.css));
    }
    if ("q" in body) {
      const names =
        body.on === undefined
          ? undefined
          : this.linker.strings(body.on, ctx, depth);
      const out: string[] = [];
      let dynamic = false;
      for (const text of this.linker.strings(body.q, ctx, depth)) {
        const parts = this.read(body.as, text, names);
        out.push(...parts.values);
        dynamic ||= parts.dynamic;
      }
      // Nothing to check is not a use; something to check that is unknown is a skipped one
      return out.length ? out : dynamic ? [WILD] : null;
    }

    const configured = this.configured.get(body.h);
    if (configured) {
      const arg = body.a[configured.arg];
      if (arg === undefined) return null;
      const values = this.linker.strings(arg, ctx, depth);
      // Testing Library's standalone queries take the container first:
      // getByTestId(container, 'save')
      const next = body.a[configured.arg + 1];
      if (
        body.m === 0 &&
        next !== undefined &&
        CONTAINER_FIRST.test(body.h) &&
        values.every(isPureWildcard)
      ) {
        const second = this.linker.strings(next, ctx, depth);
        if (second.some((value) => !isPureWildcard(value))) return second;
      }
      return values;
    }

    const defs = this.matchingDefs(body, ctx.file);
    if (!defs.length) return null;
    const out: string[] = [];
    let resolved = false;
    for (const def of defs) {
      const env = this.linker.bind(def.ps.slice(def.off), body.a, ctx, depth);
      const values = this.evaluate(def.b, { file: def.file, env }, depth + 1);
      if (values) {
        resolved = true;
        out.push(...values);
      }
    }
    return resolved ? out : null;
  }

  /** Reads one argument of a selector-taking call, the way its `as` says to. */
  private read(as: string, text: string, names: string[] | undefined): Parts {
    switch (as) {
      case "s":
        return selectorParts(text, false, this.want);
      case "x":
        return selectorParts(text, true, this.want);
      case "i":
        return valueParts("id", text, this.want);
      case "c":
        return valueParts("class", text, this.want);
      case "n":
        if (!this.want.nativeIds) return valueParts("id", text, this.want);
        return isPureWildcard(text)
          ? { values: [], dynamic: true }
          : { values: text ? [text] : [], dynamic: false };
      case "t":
        return textParts(text, this.want);
      case "ti":
        // Only the loose tier compares text without regard to case
        return this.want.loose ? textParts(text, this.want) : NO_PARTS;
      case "a": {
        const values: string[] = [];
        let dynamic = false;
        for (const name of names ?? []) {
          if (name.includes(WILD)) continue;
          const parts = valueParts(name, text, this.want);
          values.push(...parts.values);
          dynamic ||= parts.dynamic;
        }
        return { values, dynamic };
      }
      default:
        return as.startsWith("a:")
          ? valueParts(as.slice(2), text, this.want)
          : NO_PARTS;
    }
  }

  /** Helper definitions this call can refer to, erring on the side of "not a helper". */
  private matchingDefs(
    body: Extract<Body, { h: string }>,
    file: string,
  ): LocatedDef[] {
    const all = this.defs.get(body.h);
    if (!all) return [];

    if (body.m === 2) return all.filter((def) => def.st === "command");

    if (body.m === 1) {
      const methods = all.filter((def) => def.st === "member");
      // If other, unrelated methods share the name we can't tell which one is being called
      const functions = new Set(methods.map((def) => `${def.file}:${def.id}`))
        .size;
      return (this.methodCounts.get(body.h) ?? 0) > functions ? [] : methods;
    }

    const bare = all.filter((def) => def.st === "bare");
    const origin = this.linker.origin(file, body.h);
    if (origin) return bare.filter((def) => def.top && def.file === origin);
    // Declared inside a function in this file (not importable, so it can't be anyone else's)
    const local = bare.filter((def) => !def.top && def.file === file);
    if (local.length) return local;
    // A global, or an import we couldn't follow: accept only an unambiguous definition
    const top = bare.filter((def) => def.top);
    return new Set(top.map((def) => def.file)).size === 1 ? top : [];
  }
}
