/**
 * Link step: combines the per-file facts of every test file and works out which attribute
 * values each use site asks for.
 */
import { extractAttrValues, type CssMatchers } from "./css.js";
import type {
  Body,
  HelperAlias,
  HelperDef,
  TestFacts,
} from "./extract-tests.js";
import {
  selectorParts,
  textParts,
  valueParts,
  type Parts,
  type Wanted,
} from "./selector.js";
import {
  COMMONJS,
  Linker,
  WILD,
  couldImport,
  isPureWildcard,
  type Ctx,
  type ModuleSource,
  type Owner,
  type Sym,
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

/** A helper a call refers to, and how many of its leading parameters the call leaves out. */
interface Match {
  def: LocatedDef;
  off: number;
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

/** Several helpers go by the name, and nothing says which one a call means. */
const AMBIGUOUS = "ambiguous";

/** `[${attribute}="save"]`, when nothing is known about `attribute`. */
const UNKNOWN_ATTRIBUTE = new RegExp(`[\\[@]${WILD}\\s*[~|^$*]?=`);

const asMatch = (def: LocatedDef): Match => ({ def, off: def.off });

/**
 * A name without what page objects are usually called on top of it, for telling whether a
 * receiver is named after a class: `billingPage` and `BillingPage` are both `billing`.
 */
const plainName = (name: string) => {
  const plain = name.toLowerCase().replace(/[^a-z0-9]/g, "");
  return (
    plain.replace(
      /(?:pageobject|page|po|component|view|screen|section|panel|dialog|modal|form|widget|fragment)$/,
      "",
    ) || plain
  );
};

export class UseResolver {
  private linker: Linker;
  private defs = new Map<string, LocatedDef[]>();
  private methodCounts = new Map<string, number>();
  private aliases = new Map<string, (HelperAlias & { file: string })[]>();
  private configured = new Map<string, ConfiguredHelper>();
  private names: Set<string> | undefined;

  constructor(
    private files: Map<string, TestFacts>,
    private css: CssMatchers,
    helpers: ConfiguredHelper[],
    transforms: Record<string, Transform>,
    private want: Wanted = NOTHING_WANTED,
    modules?: ModuleSource,
  ) {
    this.linker = new Linker(files, transforms, modules);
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
      for (const alias of facts.aliases ?? []) {
        const list = this.aliases.get(alias.n);
        if (list) list.push({ ...alias, file });
        else this.aliases.set(alias.n, [{ ...alias, file }]);
      }
    }
  }

  /** Every helper name worth looking for at call sites. */
  helperNames(): Set<string> {
    return (this.names ??= new Set([
      ...this.configured.keys(),
      ...this.defs.keys(),
      ...this.aliases.keys(),
    ]));
  }

  /**
   * The names a file calls that may be helpers and haven't been looked at yet. A helper may
   * go by another name here: `import { el as byTest }`, `import byTest from`, `const q = el`.
   */
  wanted(facts: TestFacts, file: string): string[] {
    const names = this.helperNames();
    const scanned = new Set(facts.scanned);
    const isHelper = (name: string, hops: number): boolean => {
      if (names.has(name)) return true;
      // What a module exports by default goes by whatever name the import gives it
      const imported = facts.imports[name];
      if (imported) {
        if (
          names.has(imported[1]) ||
          imported[1] === "default" ||
          imported[1] === COMMONJS
        ) {
          return true;
        }
        // Exported under another name than it is declared by: `export { el as byTest }`
        const origin = this.linker.origin(file, name);
        return origin !== undefined && names.has(origin.name);
      }
      const declared = facts.decls[name];
      return (
        hops < 4 &&
        typeof declared === "object" &&
        declared.k === "ref" &&
        isHelper(declared.n, hops + 1)
      );
    };
    return facts.callees.filter(
      (name) => !scanned.has(name) && isHelper(name, 0),
    );
  }

  /**
   * The attribute values a use site asks for, with WILD for unknown spans.
   * `null` means the call turned out not to be a selector helper at all.
   */
  resolve(body: Body, file: string): string[] | null {
    const values = this.evaluate(body, { file, env: null }, 0);
    return values && [...new Set(values)];
  }

  /**
   * Evaluates a use once for each item of the loops it sits in, so that what it reads from
   * one item stays together.
   */
  private evaluate(body: Body, ctx: Ctx, depth: number): string[] | null {
    if (depth > MAX_HELPER_DEPTH) return [WILD];
    if ("v" in body) return body.v;
    const syms: Sym[] =
      "css" in body
        ? [body.css]
        : "q" in body
          ? body.on === undefined
            ? [body.q]
            : [body.q, body.on]
          : body.a;
    if (!this.linker.loopsOver(syms)) return this.once(body, ctx, depth);
    const out: string[] = [];
    let resolved = false;
    const complete = this.linker.each(syms, ctx, (bound) => {
      const values = this.once(body, bound, depth);
      if (values) {
        resolved = true;
        out.push(...values);
      }
    });
    if (!complete) return [WILD];
    return resolved ? out : null;
  }

  private once(body: Body, ctx: Ctx, depth: number): string[] | null {
    if ("v" in body) return body.v;
    if ("css" in body) {
      // A regular expression in a selector says nothing about the selector
      const strings = this.linker.strings(body.css, ctx, depth, false);
      const values = strings.flatMap((css) => extractAttrValues(css, this.css));
      if (values.length) return values;
      // A selector on a test attribute that can't be read is a use all the same. One that
      // turned out to be on some other attribute is none
      return strings.some(
        (css) => this.css.known.test(css) || UNKNOWN_ATTRIBUTE.test(css),
      )
        ? [WILD]
        : null;
    }
    if ("q" in body) {
      const names =
        body.on === undefined
          ? undefined
          : this.linker.strings(body.on, ctx, depth);
      const selector = body.as === "s" || body.as === "x";
      const out: string[] = [];
      let dynamic = false;
      for (const text of this.linker.strings(body.q, ctx, depth, !selector)) {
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

    const matches = this.matchingDefs(body, ctx);
    // A helper, but which one? Better seen as unchecked than checked against the wrong one
    if (matches === AMBIGUOUS) return body.a.length ? [WILD] : null;
    if (!matches.length) return null;
    const out: string[] = [];
    let resolved = false;
    for (const { def, off } of matches) {
      const own: Ctx = { file: def.file, env: null };
      const env = this.linker.bind(def.ps.slice(off), body.a, ctx, depth, own);
      const values = this.evaluate(def.b, { file: def.file, env }, depth + 1);
      if (values) {
        resolved = true;
        out.push(...values);
      }
    }
    if (!resolved) return null;
    // Called with nothing, a helper that needs a value selects nothing that can be named
    return !body.a.length && out.every(isPureWildcard) ? null : out;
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
    ctx: Ctx,
  ): Match[] | typeof AMBIGUOUS {
    if (body.m === 2) {
      return [
        ...(this.defs.get(body.h) ?? [])
          .filter((def) => def.st === "command")
          .map(asMatch),
        ...this.aliased(body.h, "command"),
      ];
    }
    return body.m === 1
      ? this.methodDefs(body, ctx)
      : this.bareDefs(body.h, ctx.file);
  }

  /** The helpers a function called by `name` in `file` can be. */
  private bareDefs(name: string, file: string): Match[] {
    const declared = (as: string, where: string) =>
      (this.defs.get(as) ?? [])
        .filter((def) => def.st === "bare" && def.top && def.file === where)
        .map(asMatch);
    const origin = this.linker.origin(file, name);
    if (origin) return declared(origin.name, origin.file);
    // Declared inside a function in this file (not importable, so it can't be anyone else's)
    const local = (this.defs.get(name) ?? []).filter(
      (def) => def.st === "bare" && !def.top && def.file === file,
    );
    if (local.length) return local.map(asMatch);
    // A global, or an import we couldn't follow: accept only an unambiguous definition, in
    // a file the import could be of
    const unfollowed = this.linker.unfollowed(file, name);
    const names = !unfollowed
      ? [name]
      : unfollowed[1] === "default" || unfollowed[1] === "*"
        ? [name, "default"]
        : [unfollowed[1]];
    const top = names
      .flatMap((as) => this.defs.get(as) ?? [])
      .filter(
        (def) =>
          def.st === "bare" &&
          def.top &&
          (!unfollowed || couldImport(unfollowed[0], def.file)),
      );
    return new Set(top.map((def) => def.file)).size === 1
      ? top.map(asMatch)
      : [];
  }

  /** Helpers registered under `name` by handing over a function declared elsewhere. */
  private aliased(name: string, st: HelperAlias["st"]): Match[] {
    const out: Match[] = [];
    for (const alias of this.aliases.get(name) ?? []) {
      if (alias.st !== st) continue;
      for (const { def } of this.bareDefs(alias.f, alias.file)) {
        out.push({ def, off: alias.off });
      }
    }
    return out;
  }

  /** The helpers a method call can refer to: `billing.field('email')`. */
  private methodDefs(
    body: Extract<Body, { h: string }>,
    ctx: Ctx,
  ): Match[] | typeof AMBIGUOUS {
    const methods = (this.defs.get(body.h) ?? []).filter(
      (def) => def.st === "member",
    );
    // What it is called on, when that can be followed: only that class or object counts
    let owners: Owner[] =
      body.o === undefined ? [] : this.linker.owners(body.o, ctx);
    for (let level = 0; owners.length && level < 6; level++) {
      const parents: Owner[] = [];
      for (const owner of owners) {
        const own = methods.filter(
          (def) => def.file === owner.file && def.own === owner.name,
        );
        if (own.length) return own.map(asMatch);
        // `{ el }` and `import * as`: the member is a function declared on its own
        const target = this.linker.member(owner, body.h);
        if (target) {
          return (this.defs.get(target.name) ?? [])
            .filter(
              (def) => def.st === "bare" && def.top && def.file === target.file,
            )
            .map(asMatch);
        }
        // It has a method by that name which is no helper, or no such export
        if (
          this.files.get(owner.file)?.owned?.[owner.name]?.includes(body.h) ||
          (typeof owner.sym === "object" && owner.sym.k === "ns")
        ) {
          return [];
        }
        parents.push(...this.linker.superOf(owner));
      }
      owners = parents;
    }

    const registered = this.aliased(body.h, "member");
    if (!methods.length) return registered;
    const functions = new Set(methods.map((def) => `${def.file}:${def.id}`))
      .size;
    const others = (this.methodCounts.get(body.h) ?? 0) - functions;
    if (functions === 1 && others <= 0) {
      return [...methods.map(asMatch), ...registered];
    }
    // Several methods go by this name. The receiver may be named after the class of one
    if (body.r !== undefined) {
      const wanted = plainName(body.r);
      const named = methods.filter(
        (def) => def.own !== undefined && plainName(def.own) === wanted,
      );
      if (
        named.length &&
        new Set(named.map((def) => `${def.file}:${def.own}`)).size === 1
      ) {
        return named.map(asMatch);
      }
      if (this.plainOwners(body.h).has(wanted)) return [];
    }
    return AMBIGUOUS;
  }

  private plain = new Map<string, Set<string>>();

  /** The classes and objects that have a method by this name which is not a helper. */
  private plainOwners(method: string): Set<string> {
    let owners = this.plain.get(method);
    if (!owners) {
      owners = new Set();
      const helpers = new Set(
        (this.defs.get(method) ?? []).map((def) => `${def.file}:${def.own}`),
      );
      for (const [file, facts] of this.files) {
        for (const [owner, names] of Object.entries(facts.owned ?? {})) {
          if (names.includes(method) && !helpers.has(`${file}:${owner}`)) {
            owners.add(plainName(owner));
          }
        }
      }
      this.plain.set(method, owners);
    }
    return owners;
  }
}
